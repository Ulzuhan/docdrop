package store

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestFlujoYReservaCompartenElHuecoExacto(t *testing.T) {
	const m = 1 << 20
	s, _ := nuevo(t, 10*m)
	id := "010203040506"
	if n := s.ReservarFlujo(id, func(int64) int64 { return 6 * m }); n != 6*m {
		t.Fatal(n)
	}
	if err := s.CrearEntrada(id); err != nil {
		t.Fatal(err)
	}
	blob, _ := s.RutaBlob(id)
	if err := os.WriteFile(blob, make([]byte, 3*m), 0600); err != nil {
		t.Fatal(err)
	}
	if c := s.Capacidad(); c.Directos != 6*m || c.Usados != 0 || c.Disponible != 4*m {
		t.Fatal(c)
	}
	if ok, err := s.ConCuota(4*m, func() error { return nil }); !ok || err != nil {
		t.Fatal(ok, err)
	}
	if n := s.Reservar(func(int64) int64 { return 4*m + 1 }); n != 0 {
		t.Fatal(n)
	}
	s.CerrarFlujo(id)
	s.CerrarFlujo(id)
	if c := s.Capacidad(); c.Directos != 0 || c.Usados != 3*m || c.Disponible != 7*m {
		t.Fatal(c)
	}
}

func TestVolumenEscasoYArchivoDisperso(t *testing.T) {
	const m = 1 << 20
	s, _ := nuevo(t, 100*m)
	s.libres = func(string) (int64, error) { return 9 * m, nil }
	if c := s.Capacidad(); c.Disponible != 8*m || !c.DiscoLimitado {
		t.Fatal(c)
	}
	id := "0abababababc"
	if err := s.CrearEntrada(id); err != nil {
		t.Fatal(err)
	}
	blob, _ := s.RutaBlob(id)
	if err := os.WriteFile(blob, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(blob, 6*m); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(blob), "session.json"), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(blob)
	if err != nil {
		t.Fatal(err)
	}
	free := int64(2*m) + asignados(fi)
	if c := s.Capacidad(); c.Parciales != 6*m || c.Disponible != free || !c.DiscoLimitado || len(c.Sesiones) != 1 {
		t.Fatal(c)
	}
	if ok, _ := s.ConCuota(free+1, func() error { t.Fatal("admitida"); return nil }); ok {
		t.Fatal("se ha sobrepasado el disco")
	}
	s.libres = func(string) (int64, error) { return 0, errors.New("disco inaccesible") }
	if n := s.Reservar(func(v int64) int64 { return v }); n != 0 {
		t.Fatal(n)
	}
	if c := s.Capacidad(); !c.DiscoLimitado || c.Usados != 6*m || c.Disponible != 0 {
		t.Fatal(c)
	}
	s.libres = func(string) (int64, error) { return 200 * m, nil }
	if ok, _ := s.ConCuota(94*m, func() error { return nil }); !ok {
		t.Fatal("no se recuperó el espacio")
	}
}

func TestLimpiezaNoInterrumpeUnaSubidaDirectaLenta(t *testing.T) {
	s, reloj := nuevo(t, 64<<20)
	id := "abcdef123456"
	if n := s.ReservarFlujo(id, func(int64) int64 { return 8 << 20 }); n == 0 {
		t.Fatal("sin reserva")
	}
	if err := s.CrearEntrada(id); err != nil {
		t.Fatal(err)
	}
	blob, _ := s.RutaBlob(id)
	if err := os.WriteFile(blob, []byte("en vuelo"), 0600); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Dir(blob)
	if err := os.Chtimes(dir, *reloj, *reloj); err != nil {
		t.Fatal(err)
	}
	*reloj = reloj.Add(2 * time.Hour)
	if b := s.Limpiar(); len(b) != 0 {
		t.Fatal("el barrido interrumpió una subida directa", b)
	}
	if data, err := os.ReadFile(blob); err != nil || string(data) != "en vuelo" {
		t.Fatal("se perdieron bytes")
	}
	s.CerrarFlujo(id)
	if b := s.Limpiar(); len(b) != 1 || b[0] != id {
		t.Fatal("quedó un huérfano tras cerrar sin publicar", b)
	}
}

func TestNoConfundirUnaFichaDañadaConUnHuerfano(t *testing.T) {
	for _, name := range []string{"meta.json", "session.json"} {
		s, reloj := nuevo(t, 64<<20)
		id := "123456abcdef"
		if err := s.CrearEntrada(id); err != nil {
			t.Fatal(err)
		}
		dir, _ := s.DirEntrada(id)
		if err := os.WriteFile(filepath.Join(dir, name), []byte("{"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(dir, *reloj, *reloj); err != nil {
			t.Fatal(err)
		}
		*reloj = reloj.Add(48 * time.Hour)
		if b := s.Limpiar(); len(b) != 0 {
			t.Fatal("el barrido general no debe borrar entradas con ficha o sesión", name, b)
		}
	}
}
