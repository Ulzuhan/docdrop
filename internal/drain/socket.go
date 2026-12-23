package drain

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const plazo = 5 * time.Second

func ruta(dir string) (string, error) {
	path := filepath.Join(dir, "control.sock")
	if !filepath.IsAbs(dir) || len(path) > 100 {
		return "", errors.New("directorio privado de drenaje no válido")
	}
	return path, nil
}

// Escuchar crea su propio directorio. Nunca borra un socket ajeno ni
// reutiliza una ruta que ya existiera en el volumen temporal.
func Escuchar(dir string, c *Control) (func(), error) {
	path, err := ruta(dir)
	if err != nil {
		return nil, err
	}
	if err = os.Mkdir(dir, 0700); err != nil {
		return nil, err
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		_ = os.Remove(dir)
		return nil, err
	}
	cerrar := func() { _ = l.Close(); _ = os.Remove(dir) }
	if err = os.Chmod(path, 0600); err != nil {
		cerrar()
		return nil, err
	}
	go func() {
		for {
			conn, err := l.Accept()
			if err != nil {
				return
			}
			atender(conn, c)
		}
	}()
	return cerrar, nil
}

// Una orden por conexión. El cliente cierra su mitad de escritura para que
// una orden truncada o doble no tenga efecto.
func atender(conn net.Conn, c *Control) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(plazo))
	b, err := io.ReadAll(io.LimitReader(conn, 49))
	if err != nil || len(b) > 48 || len(b) == 0 || b[len(b)-1] != '\n' {
		return
	}
	accion, turno, separador := strings.Cut(string(b[:len(b)-1]), " ")
	if separador && turno == "" {
		return
	}
	estado, err := c.Ejecutar(accion, turno)
	if err == nil {
		_ = json.NewEncoder(conn).Encode(estado)
	}
}

// Consultar no abre el almacén. Una respuesta ausente o inválida es un
// error para el controlador, nunca un permiso de corte.
func Consultar(dir string, args []string) (Estado, error) {
	if len(args) < 1 || len(args) > 2 {
		return Estado{}, errOrden
	}
	turno := ""
	if len(args) == 2 {
		turno = args[1]
		if turno == "" {
			return Estado{}, errOrden
		}
	}
	if !valida(args[0], turno) {
		return Estado{}, errOrden
	}
	path, err := ruta(dir)
	if err != nil {
		return Estado{}, err
	}
	conn, err := net.DialTimeout("unix", path, plazo)
	if err != nil {
		return Estado{}, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(plazo))
	if _, err = io.WriteString(conn, strings.Join(args, " ")+"\n"); err != nil {
		return Estado{}, err
	}
	if err = conn.(*net.UnixConn).CloseWrite(); err != nil {
		return Estado{}, err
	}
	var datos struct {
		Instancia               string
		Ocupado, Cerrado, Listo *bool
		Carga                   *Carga
	}
	b, err := io.ReadAll(io.LimitReader(conn, 512))
	if err != nil || len(b) >= 512 || json.Unmarshal(b, &datos) != nil || !turnoValido.MatchString(datos.Instancia) ||
		datos.Ocupado == nil || datos.Cerrado == nil || datos.Listo == nil ||
		(*datos.Listo && (!*datos.Cerrado || *datos.Ocupado)) {
		return Estado{}, errors.New("el control de drenaje no confirmó la orden")
	}
	return Estado{Instancia: datos.Instancia, Ocupado: *datos.Ocupado, Cerrado: *datos.Cerrado, Listo: *datos.Listo, Carga: datos.Carga}, nil
}
