package store

import (
	"errors"
	"os"
	"path/filepath"
	"time"
)

// La cuota, que es lo que impide que subir hasta llenar el disco tumbe la
// máquina, y la reserva de espacio que la hace de verdad exclusiva.
//
// El candado se toma para COMPROBAR y APARTAR, y se suelta antes de transmitir.
// Sostenerlo durante toda la transferencia cierra la carrera —dos subidas
// viendo el mismo hueco libre— pero serializa el servicio entero: medido en la
// versión de Node, una subida de 1 MB tardaba 3,2 segundos esperando a otra que
// goteaba, y con un fichero de varios gigas desde una casa eso son minutos con
// todo el mundo parado.

const claveCuota = "quota" // no puede chocar con un id: los ids son hexadecimales

// Cuánto se conserva el recuento de disco. El panel pide el listado cada 10 s
// por pestaña abierta, y recorrer el almacén en cada petición es E/S tirada.
const vidaUsado = 5 * time.Second

func (s *Store) InvalidarUsado() {
	s.cuotaMu.Lock()
	s.usadoVale = false
	s.cuotaMu.Unlock()
}

// Usados incluye el tamaño lógico completo de los archivos por bloques.
// Directos cuenta cada subida por streaming una sola vez, incluso si ya se
// escribió parte de su contenido. Parciales es un subconjunto de Usados.
// No exponemos el tamaño del disco ni las rutas de las sesiones.
type Capacidad struct {
	Usados        int64    `json:"usedBytes"`
	Directos      int64    `json:"reservedBytes"`
	Parciales     int64    `json:"partialBytes"`
	Disponible    int64    `json:"availableBytes"`
	Total         int64    `json:"totalBytes"`
	Maximo        int64    `json:"maxFileBytes"`
	DiscoLimitado bool     `json:"diskLimited"`
	Sesiones      []string `json:"-"`
}

func (s *Store) Capacidad() Capacidad {
	s.cuotaMu.Lock()
	defer s.cuotaMu.Unlock()
	if !s.usadoVale || s.ahora().Sub(s.usadoEn) >= vidaUsado {
		s.capacidad = s.medir()
		s.usadoEn, s.usadoVale = s.ahora(), true
	}
	return s.capacidad
}

// medir se ejecuta bajo cuotaMu. Nunca espera por el cuerpo de una petición.
// Un recuento anterior a la liberación de una reserva no puede repoblar después la caché.
func (s *Store) medir() Capacidad {
	c := Capacidad{Total: s.maxTotal, Maximo: s.maxFile, Directos: s.reservados}
	pendiente := c.Directos
	entradas, err := os.ReadDir(s.dir)
	if err != nil {
		c.DiscoLimitado = true
		return c
	}
	for _, e := range entradas {
		id := e.Name()
		if !e.IsDir() || !IDValido(id) {
			continue
		}
		base := filepath.Join(s.dir, id)
		info, err := os.Stat(filepath.Join(base, "file"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.Mode().IsRegular() {
			c.DiscoLimitado = true
			continue
		}
		if reserva, ok := s.flujos[id]; ok {
			pendiente -= min(reserva, asignados(info))
			continue
		}
		c.Usados += info.Size()
		_, err = os.Stat(filepath.Join(base, "session.json"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			c.DiscoLimitado = true
			continue
		}
		c.Sesiones = append(c.Sesiones, id)
		c.Parciales += info.Size()
		// Truncate crea un archivo disperso. La cuota lógica ya lo incluye,
		// pero el sistema de archivos aún no ha asignado todos los bloques.
		pendiente += max(0, info.Size()-asignados(info))
	}
	libres, err := s.libres(s.dir)
	if err != nil || c.DiscoLimitado {
		c.DiscoLimitado = true
		return c
	}
	logico := max(0, c.Total-c.Usados-c.Directos)
	// Dejar margen para metadatos y operaciones de cierre, también en volúmenes pequeños.
	margen := min(int64(64<<20), s.maxTotal/100)
	c.Disponible = min(logico, max(0, libres-pendiente-margen))
	c.DiscoLimitado = c.Disponible < logico
	return c
}

func (s *Store) Usado() int64 { return s.Capacidad().Usados }

func (s *Store) Reservados() int64 {
	s.cuotaMu.Lock()
	defer s.cuotaMu.Unlock()
	return s.reservados
}

func (s *Store) disponible() int64 { return s.Capacidad().Disponible }

// Reservar aparta sitio para una subida que va a empezar.
//
// `pedir` recibe lo que queda libre de verdad —lo que hay en disco y lo que
// otras subidas ya han prometido— y devuelve cuánto quiere apartar, o 0 si no
// cabe. Lo que devuelve esta función hay que soltarlo SIEMPRE, pase lo que pase.
func (s *Store) Reservar(pedir func(disponible int64) int64) int64 {
	return s.ReservarFlujo("", pedir)
}

// ReservarFlujo vincula la reserva al blob hasta que finaliza la petición.
func (s *Store) ReservarFlujo(id string, pedir func(int64) int64) int64 {
	soltar := s.candados.tomar(claveCuota)
	defer soltar()

	s.InvalidarUsado()
	libre := s.disponible()
	quiere := pedir(libre)
	if quiere <= 0 || quiere > libre {
		return 0
	}
	s.cuotaMu.Lock()
	if id != "" {
		if _, existe := s.flujos[id]; existe || !IDValido(id) {
			s.cuotaMu.Unlock()
			return 0
		}
		s.flujos[id] = quiere
	}
	s.usadoVale = false
	s.reservados += quiere
	s.cuotaMu.Unlock()
	return quiere
}

// Soltar devuelve lo apartado. Va siempre en un `defer`: si no se suelta, el
// hueco queda reservado para siempre y la instancia se queda sin sitio sola.
func (s *Store) Soltar(bytes int64) {
	if bytes <= 0 {
		return
	}
	s.cuotaMu.Lock()
	defer s.cuotaMu.Unlock()
	s.soltar(bytes)
}

func (s *Store) CerrarFlujo(id string) {
	s.cuotaMu.Lock()
	defer s.cuotaMu.Unlock()
	n := s.flujos[id]
	delete(s.flujos, id)
	s.soltar(n)
}

func (s *Store) soltar(bytes int64) {
	s.reservados -= bytes
	if s.reservados < 0 {
		s.reservados = 0
	}
	// Lo que llegó a escribirse ya está en disco: el siguiente tiene que verlo.
	s.usadoVale = false
}

// ConPresupuesto ejecuta `crear` con el candado de cuota puesto: la
// comprobación y la creación de la entrada pasan a ser una sola operación.
//
// Antes eran dos pasos con un recuento cacheado en medio, así que varias
// subidas simultáneas leían el mismo total viejo y todas reservaban el hueco
// entero: cinco subidas de 100 MB cabían en un almacén de 100 MB.
func (s *Store) ConPresupuesto(crear func(disponible int64) error) error {
	soltar := s.candados.tomar(claveCuota)
	defer soltar()

	s.InvalidarUsado()
	err := crear(s.disponible())
	// Una entrada a medio crear también ocupa: el siguiente tiene que verla.
	s.InvalidarUsado()
	return err
}

// ConCuota crea sólo si `bytes` cabe. El booleano dice si cupo.
func (s *Store) ConCuota(bytes int64, crear func() error) (bool, error) {
	cupo := false
	err := s.ConPresupuesto(func(disponible int64) error {
		if bytes > disponible {
			return nil
		}
		cupo = true
		return crear()
	})
	if err != nil {
		return false, err
	}
	return cupo, nil
}
