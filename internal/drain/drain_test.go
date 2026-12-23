package drain

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const turno = "abcdef0123456789abcdef0123456789"
const otro = "0123456789abcdef0123456789abcdef"

func vacio() (bool, error) { return false, nil }

func TestEsperaSinCerrarYRecuperaAlPerderElControlador(t *testing.T) {
	ahora := time.Now()
	c := Nuevo(func() time.Time { return ahora }, vacio)
	if !c.Admitir() {
		t.Fatal("admisión inicial")
	}
	e, err := c.Ejecutar("begin", turno)
	if err != nil || e.Listo || e.Cerrado || !e.Ocupado || !c.Admitir() {
		t.Fatal(e, err)
	}
	c.Terminar()
	if e, err := c.Ejecutar("status", turno); err != nil || e.Listo || !e.Ocupado {
		t.Fatal(e, err)
	}
	c.Actividad()
	c.Terminar()
	ahora = ahora.Add(reposo - time.Nanosecond)
	if e, err := c.Ejecutar("status", turno); err != nil || e.Listo || !e.Ocupado {
		t.Fatal(e, err)
	}
	ahora = ahora.Add(time.Nanosecond)
	for _, accion := range []string{"status", "begin"} {
		v, err := c.Ejecutar(accion, turno)
		if err != nil || !v.Listo || !v.Cerrado || v.Ocupado || c.Admitir() || v.Instancia != e.Instancia {
			t.Fatal(v, err)
		}
	}
	for _, accion := range []string{"begin", "resume", "status"} {
		if _, err := c.Ejecutar(accion, otro); err == nil || c.Admitir() {
			t.Fatal("turno ajeno", accion)
		}
	}
	ahora = ahora.Add(vigencia - time.Second)
	if v, err := c.Ejecutar("inspect", ""); err != nil || !v.Ocupado || v.Listo || !v.Cerrado {
		t.Fatal(v, err)
	}
	ahora = ahora.Add(time.Second)
	if !c.Admitir() {
		t.Fatal("inspect no debe renovar el cierre")
	}
	c.Terminar()
	if _, err := c.Ejecutar("status", turno); err == nil {
		t.Fatal("turno caducado")
	}
	if v, err := c.Ejecutar("begin", otro); err != nil || !v.Listo {
		t.Fatal(v, err)
	}
}

func TestNoSellaUnaLecturaObsoleta(t *testing.T) {
	dentro, fin := make(chan struct{}), make(chan struct{})
	c := Nuevo(time.Now, func() (bool, error) { close(dentro); <-fin; return false, nil })
	respuesta := make(chan Estado, 1)
	go func() { e, _ := c.Ejecutar("begin", turno); respuesta <- e }()
	<-dentro
	if !c.Admitir() {
		t.Fatal("el recorrido impide subir")
	}
	c.Terminar()
	close(fin)
	if v := <-respuesta; !v.Ocupado || v.Cerrado || v.Listo {
		t.Fatal(v)
	}
}

func TestErrorAlObservarNoAutorizaParar(t *testing.T) {
	c := Nuevo(time.Now, func() (bool, error) { return false, errors.New("lectura") })
	for _, orden := range [][2]string{{"inspect", ""}, {"begin", turno}, {"status", turno}} {
		if v, err := c.Ejecutar(orden[0], orden[1]); err == nil || v.Listo || !c.Admitir() {
			t.Fatal(orden, v, err)
		}
		c.Terminar()
	}
	if _, err := c.Ejecutar("resume", turno); err != nil {
		t.Fatal(err)
	}
}

func TestSocketPrivado(t *testing.T) {
	raiz, err := os.MkdirTemp("/tmp", "dd-control-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(raiz)
	dir := filepath.Join(raiz, "privado")
	c := Nuevo(time.Now, vacio)
	cerrar, err := Escuchar(dir, c)
	if err != nil {
		t.Fatal(err)
	}
	defer cerrar()
	for path, mode := range map[string]os.FileMode{dir: 0700, filepath.Join(dir, "control.sock"): 0600} {
		if info, err := os.Stat(path); err != nil || info.Mode().Perm() != mode {
			t.Fatal(path, err)
		}
	}
	for _, ruta := range []string{"", "relativo", dir, "/" + strings.Repeat("x", 101)} {
		if otro, err := Escuchar(ruta, c); err == nil {
			otro()
			t.Fatal("aceptó", ruta)
		}
	}
	for _, args := range [][]string{nil, {"inspect", ""}, {"inspect", turno}, {"begin"}, {"begin", "x"}, {"begin", strings.ToUpper(turno)}, {"status", turno}, {"begin", turno, "extra"}} {
		if _, err := Consultar(dir, args); err == nil {
			t.Fatal("aceptó", args)
		}
	}
	if v, err := Consultar(dir, []string{"inspect"}); err != nil || v.Listo || v.Cerrado || v.Ocupado {
		t.Fatal(v, err)
	}
	c.Cuotas(900, 300)
	if !c.Admitir() || !c.Admitir() {
		t.Fatal("no se admitieron las dos transferencias")
	}
	v, err := Consultar(dir, []string{"inspect"})
	if err != nil || v.Carga == nil || *v.Carga != (Carga{Activas: 2, MaxTotal: 900, MaxFichero: 300}) || !v.Ocupado {
		t.Fatal(v, err)
	}
	c.Terminar()
	c.Terminar()
	for _, accion := range []string{"begin", "status", "resume"} {
		v, err := Consultar(dir, []string{accion, turno})
		if err != nil || v.Carga != nil || v.Instancia != c.instancia || v.Listo != (accion != "resume") || v.Cerrado != v.Listo {
			t.Fatal(v, err)
		}
	}
	if !c.Admitir() {
		t.Fatal("resume no reabrió")
	}
	c.Terminar()
}
