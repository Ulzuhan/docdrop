package uploads

import (
	"os"
	"testing"
	"time"
)

func TestPendientesEntrePeticionesYTrasReiniciar(t *testing.T) {
	s, g, reloj := banco(t)
	comprobar := func(want bool) {
		t.Helper()
		nuevo := Nuevo(s, TrozoMinimo, nil)
		if got, err := nuevo.Pendientes(); err != nil || got != want {
			t.Fatal("pendientes", got, err)
		}
	}
	comprobar(false)
	for _, final := range []string{"completar", "cancelar", "barrer"} {
		ses, err := g.Crear(Entrada{Nombre: "test.bin", Tamano: 8})
		if err != nil {
			t.Fatal(err)
		}
		comprobar(true)
		escribirTrozo(t, s, g, ses, 0, 'a')
		comprobar(true)
		switch final {
		case "completar":
			if _, _, err := g.Completar(ses); err != nil {
				t.Fatal(err)
			}
		case "cancelar":
			if err := g.Abortar(ses.ID); err != nil {
				t.Fatal(err)
			}
		case "barrer":
			*reloj = reloj.Add(VidaSesion + time.Second)
			comprobar(true)
			g.LimpiarSesiones()
		}
		comprobar(false)
	}
	if err := os.Rename(s.Dir(), s.Dir()+"-offline"); err != nil {
		t.Fatal(err)
	}
	defer os.Rename(s.Dir()+"-offline", s.Dir())
	if _, err := g.Pendientes(); err == nil {
		t.Fatal("ausencia de almacén interpretada como reposo")
	}
}
