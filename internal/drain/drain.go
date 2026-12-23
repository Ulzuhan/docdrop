// Package drain coordina el relevo de un proceso sin exponer una ruta HTTP.
package drain

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"regexp"
	"sync"
	"time"
)

const (
	reposo   = 15 * time.Second // reintentos de red, rangos y entregas al proxy
	vigencia = 90 * time.Second // si muere el controlador, la admisión se recupera sola
)

var turnoValido = regexp.MustCompile("^[0-9a-f]{32}$")
var errOrden = errors.New("orden o turno de drenaje no válido")

// Estado sólo expone datos agregados al controlador local. Listo exige un
// cierre efectivo. Una mera observación de inactividad nunca autoriza a parar.
type Estado struct {
	Instancia string `json:"instancia"`
	Ocupado   bool   `json:"ocupado"`
	Cerrado   bool   `json:"cerrado"`
	Listo     bool   `json:"listo"`
	Carga     *Carga `json:"carga,omitempty"`
}

// Carga es una lectura puntual del control local. No incluye rutas, cuentas ni identificadores.
type Carga struct {
	Activas    int   `json:"activas"`
	MaxTotal   int64 `json:"max_total_bytes"`
	MaxFichero int64 `json:"max_fichero_bytes"`
}

type Control struct {
	instancia  string
	ahora      func() time.Time
	pendientes func() (bool, error)

	orden      sync.Mutex
	mu         sync.Mutex
	turno      string
	vence      time.Time
	cerrado    bool
	activas    int
	cuotas     Carga
	generacion uint64
	hasta      time.Time
}

func Nuevo(ahora func() time.Time, pendientes func() (bool, error)) *Control {
	var id [16]byte
	rand.Read(id[:])
	return &Control{instancia: hex.EncodeToString(id[:]), ahora: ahora, pendientes: pendientes}
}

// Cuotas aporta los límites de la instancia sin releer el entorno ni recorrer el almacén.
func (c *Control) Cuotas(total, fichero int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cuotas = Carga{MaxTotal: total, MaxFichero: fichero}
}

func (c *Control) caducar() {
	if c.turno != "" && !c.ahora().Before(c.vence) {
		c.turno = ""
		c.cerrado = false
	}
}

// Admitir y el último paso de status son mutuamente excluyentes.
func (c *Control) Admitir() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.caducar()
	if c.cerrado {
		return false
	}
	c.activas++
	c.generacion++
	return true
}

func (c *Control) Terminar() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.activas--
}

// Actividad se marca al salir del envío o la recepción de bytes, incluso si
// hubo un corte de red. Un error de validación no alarga el periodo de reposo.
func (c *Control) Actividad() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.hasta = c.ahora().Add(reposo)
}

func valida(accion, turno string) bool {
	switch accion {
	case "inspect":
		return turno == ""
	case "begin", "status", "resume":
		return turnoValido.MatchString(turno)
	}
	return false
}

// Ejecutar deja pasar trabajo mientras espera, incluidos los siguientes
// trozos. Sólo cierra si no hay manejadores ni sesiones por completar.
func (c *Control) Ejecutar(accion, turno string) (Estado, error) {
	if !valida(accion, turno) {
		return Estado{}, errOrden
	}
	c.orden.Lock()
	defer c.orden.Unlock()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.caducar()
	estado := Estado{Instancia: c.instancia}
	if accion == "inspect" {
		carga := c.cuotas
		carga.Activas = c.activas
		estado.Carga = &carga
	}
	if accion == "inspect" && c.turno != "" {
		estado.Ocupado = true
		estado.Cerrado = c.cerrado
		return estado, nil
	}
	if accion == "begin" && c.turno == "" {
		c.turno = turno
		c.vence = c.ahora().Add(vigencia)
	}
	if turno != c.turno {
		return Estado{}, errOrden
	}
	if accion == "resume" {
		c.turno = ""
		c.cerrado = false
		return estado, nil
	}
	if !c.cerrado {
		estado.Ocupado = c.activas != 0 || c.ahora().Before(c.hasta)
		if !estado.Ocupado {
			// Un recorrido lento del almacén no puede frenar las peticiones.
			// Incluso si una subida empezó Y terminó durante el recorrido,
			// podría haber creado una sesión que éste no llegó a ver.
			generacion := c.generacion
			c.mu.Unlock()
			pendientes, err := c.pendientes()
			c.mu.Lock()
			if err != nil {
				return Estado{}, err
			}
			c.caducar()
			if turno != c.turno {
				return Estado{}, errOrden
			}
			estado.Ocupado = pendientes || c.generacion != generacion
			if estado.Carga != nil {
				estado.Carga.Activas = c.activas
			}
		}
		c.cerrado = accion != "inspect" && !estado.Ocupado
	}
	if turno != "" {
		c.vence = c.ahora().Add(vigencia)
	}
	estado.Cerrado = c.cerrado
	estado.Listo = c.cerrado
	return estado, nil
}
