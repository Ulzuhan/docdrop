//go:build linux || darwin

package drain

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

const sello = ".docdrop-socket"

var errOcupado = errors.New("directorio de control ocupado o desconocido")

// La identidad del socket distingue restos propios de una ruta reutilizada.
// La única información persistente está en el directorio temporal privado.
func identidad(path string) (string, error) {
	st, err := os.Lstat(path)
	if err != nil || st.Mode() != (os.ModeSocket|0600) {
		return "", errOcupado
	}
	v, ok := st.Sys().(*syscall.Stat_t)
	if !ok || v.Uid != uint32(os.Geteuid()) {
		return "", errOcupado
	}
	return fmt.Sprintf("docdrop drain v1 %d %d\n", v.Dev, v.Ino), nil
}
func marcar(dir, path string) error {
	sig, err := identidad(path)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(dir, sello), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(sig)
	return errors.Join(err, f.Close())
}

func preparar(dir, path string) (func(), error) {
	err := os.Mkdir(dir, 0700)
	nuevo := err == nil
	if !nuevo && !os.IsExist(err) {
		return nil, err
	}
	st, err := os.Lstat(dir)
	if err != nil || st.Mode() != os.ModeDir|0700 || st.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return nil, errOcupado
	}
	d, err := os.Open(dir)
	if err != nil {
		return nil, err
	}
	ok := false
	defer func() {
		if !ok {
			d.Close()
		}
	}()
	if err = syscall.Flock(int(d.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return nil, errOcupado
	}
	live, err := d.Stat()
	if err != nil || !os.SameFile(st, live) {
		return nil, errOcupado
	}
	mark := filepath.Join(dir, sello)
	if !nuevo {
		files, err := d.ReadDir(-1)
		if err != nil || len(files) != 2 {
			return nil, errOcupado
		}
		sig, err := identidad(path)
		if err != nil {
			return nil, errOcupado
		}
		m, err := os.Lstat(mark)
		if err != nil || m.Mode() != 0600 || m.Size() != int64(len(sig)) || m.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
			return nil, errOcupado
		}
		data, err := os.ReadFile(mark)
		if err != nil || string(data) != sig {
			return nil, errOcupado
		}
		conn, err := net.DialTimeout("unix", path, 500*time.Millisecond)
		if err == nil {
			conn.Close()
			return nil, errOcupado
		}
		if !errors.Is(err, syscall.ECONNREFUSED) {
			return nil, errOcupado
		}
		if again, err := identidad(path); err != nil || again != sig {
			return nil, errOcupado
		}
		if err = os.Remove(path); err != nil {
			return nil, err
		}
		if err = os.Remove(mark); err != nil {
			return nil, err
		}
	}
	ok = true
	return func() { _ = os.Remove(mark); _ = os.Remove(dir); _ = d.Close() }, nil
}
