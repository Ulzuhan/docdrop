//go:build linux || darwin

package drain

import (
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRecuperarSoloSocketPropioInactivo(t *testing.T) {
	raiz, err := os.MkdirTemp("/tmp", "control-docdrop-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(raiz)
	for _, why := range []string{"propio", "escuchando", "sin-sello", "sello-incorrecto", "otro-fichero", "permisos", "enlace"} {
		t.Run(why, func(t *testing.T) {
			dir := filepath.Join(raiz, why)
			if err := os.Mkdir(dir, 0700); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, "control.sock")
			l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
			if err != nil {
				t.Fatal(err)
			}
			defer l.Close()
			l.SetUnlinkOnClose(false)
			if err := os.Chmod(path, 0600); err != nil {
				t.Fatal(err)
			}
			if why != "sin-sello" {
				if err := marcar(dir, path); err != nil {
					t.Fatal(err)
				}
			}
			if why != "escuchando" {
				l.Close()
			}
			var changeErr error
			switch why {
			case "sello-incorrecto":
				changeErr = os.WriteFile(filepath.Join(dir, sello), []byte("otro"), 0600)
			case "otro-fichero":
				changeErr = os.WriteFile(filepath.Join(dir, "otro"), []byte("a"), 0600)
			case "permisos":
				changeErr = os.Chmod(dir, 0755)
			case "enlace":
				link := dir + "-link"
				changeErr = os.Symlink(dir, link)
				dir = link
			}
			if changeErr != nil {
				t.Fatal(changeErr)
			}
			cerrar, err := Escuchar(dir, Nuevo(time.Now, vacio))
			if why == "propio" {
				if err != nil {
					t.Fatal(err)
				}
				defer cerrar()
				if _, err := Consultar(dir, []string{"inspect"}); err != nil {
					t.Fatal(err)
				}
				return
			}
			if err == nil {
				cerrar()
				t.Fatal("aceptó un control que no podía reclamar")
			}
			if _, err := os.Lstat(path); err != nil {
				t.Fatal("tocó el socket previo")
			}
		})
	}
}
