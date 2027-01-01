package uploads

import (
	"errors"
	"os"
	"testing"
)

func TestCancelarTardeNoBorraLaPublicacion(t *testing.T) {
	s, g, _ := banco(t)
	ses, err := g.Crear(Entrada{Nombre: "conservar.bin", Tamano: 16, Owner: "user:a"})
	if err != nil {
		t.Fatal(err)
	}
	escribirTrozo(t, s, g, ses, 0, 'a')
	if _, _, err := g.Completar(ses); err != nil {
		t.Fatal(err)
	}
	for _, residual := range []bool{false, true} {
		if residual {
			if err := g.escribirSesion(ses); err != nil {
				t.Fatal(err)
			}
		}
		if err := g.Abortar(ses.ID); !errors.Is(err, ErrFinalizada) {
			t.Fatal(err)
		}
		if s.LeerMeta(ses.ID) == nil || s.Usado() != 16 || len(g.ResumenDe([]string{ses.ID}, "user:a")) != 0 {
			t.Fatal("una sesión antigua modifica el archivo terminado")
		}
	}
}
func TestCreacionFallidaYBlobIncompleto(t *testing.T) {
	s, g, _ := banco(t)
	if _, err := g.Crear(Entrada{Nombre: "invalido", Tamano: -1}); err == nil {
		t.Fatal("truncate debía fallar")
	}
	if dirs, err := os.ReadDir(s.Dir()); err != nil || len(dirs) != 0 {
		t.Fatal(dirs, err)
	}
	ses, err := g.Crear(Entrada{Nombre: "corto", Tamano: 20, Owner: "user:1"})
	if err != nil {
		t.Fatal(err)
	}
	escribirTrozo(t, s, g, ses, 0, 'x')
	f, _ := s.RutaBlob(ses.ID)
	if err := os.Truncate(f, 10); err != nil {
		t.Fatal(err)
	}
	if _, _, err := g.Completar(ses); !errors.Is(err, ErrTamano) || s.LeerMeta(ses.ID) != nil || g.Leer(ses.ID) == nil {
		t.Fatal("se publicó contenido incompleto", err)
	}
}
func TestResumenPrivadoTrasReinicio(t *testing.T) {
	s, g, _ := banco(t)
	a, err := g.Crear(Entrada{Nombre: "privado", Tamano: 2*TrozoMinimo + 32, Owner: "user:a", Cifrado: true})
	if err != nil {
		t.Fatal(err)
	}
	escribirTrozo(t, s, g, a, 2, 'b')
	for _, owner := range []string{"guest:invitado", "user:b", ""} {
		if _, err := g.Crear(Entrada{Nombre: "otro", Tamano: 1, Owner: owner}); err != nil {
			t.Fatal(err)
		}
	}
	g = Nuevo(s, TrozoMinimo, nil)
	ids := s.Capacidad().Sesiones
	soltar := g.Parte(a.ID, 1)
	got := g.ResumenDe(ids, "user:a")
	soltar()
	if len(got) != 1 || got[0].ID != a.ID || got[0].Nombre != "" || got[0].Confirmado != 32 || !got[0].EnCurso {
		t.Fatal(got)
	}
	if g.ResumenDe(ids, "user:a")[0].EnCurso || len(g.ResumenDe(ids, "")) > 0 || len(g.ResumenDe(ids, "guest:invitado")) > 0 {
		t.Fatal("visibilidad")
	}
}

func TestDescartarSoloElProgresoVisto(t *testing.T) {
	s, g, _ := banco(t)
	ses, err := g.Crear(Entrada{Nombre: "en-curso.bin", Tamano: TrozoMinimo + 97, Owner: "user:nora"})
	if err != nil {
		t.Fatal(err)
	}
	soltar := g.Parte(ses.ID, 1)
	err = g.AbortarSiCoincide(ses.ID, 0)
	soltar()
	if !errors.Is(err, ErrProgreso) {
		t.Fatal("se canceló con un escritor activo", err)
	}
	escribirTrozo(t, s, g, ses, 1, 'a')
	if err := g.AbortarSiCoincide(ses.ID, 0); !errors.Is(err, ErrProgreso) || !g.ParteRecibida(ses.ID, 1) {
		t.Fatal("se perdieron partes en otra pestaña", err)
	}
	if err := g.AbortarSiCoincide(ses.ID, 97); err != nil || g.Leer(ses.ID) != nil || s.Usado() != 0 {
		t.Fatal("no liberó la reserva", err)
	}
}
