package httpapi

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

const turnoCD = "abcdef0123456789abcdef0123456789"

func TestDrenajeProtegeSubidaEntreTrozos(t *testing.T) {
	b := nuevoBanco(t)
	galleta := b.cuenta(t, "tester")
	id := b.abrirTroceada(t, galleta, 2)
	b.asentar(t)
	c := b.Drenaje()
	if e, err := c.Ejecutar("begin", turnoCD); err != nil || e.Listo || !e.Ocupado || e.Cerrado {
		t.Fatal(e, err)
	}
	for i := 0; i < 2; i++ {
		datos := bytes.Repeat([]byte{byte(i)}, int(trozoPrueba))
		if estado := <-b.lanzar(b.peticionTrozo(t, id, i, bytes.NewReader(datos), trozoPrueba, galleta, sha256Hex(datos))); estado != 200 {
			t.Fatal(estado)
		}
		b.asentar(t)
		b.reloj = b.reloj.Add(20 * time.Second)
		if e, err := c.Ejecutar("status", turnoCD); err != nil || e.Listo || !e.Ocupado || e.Cerrado {
			t.Fatal(e, err)
		}
	}
	if estado := <-b.completarEnSegundoPlano(t, id, galleta); estado != 200 {
		t.Fatal(estado)
	}
	b.asentar(t)
	b.reloj = b.reloj.Add(20 * time.Second)
	if e, err := c.Ejecutar("status", turnoCD); err != nil || !e.Listo || !e.Cerrado {
		t.Fatal(e, err)
	}
	if _, err := c.Ejecutar("resume", turnoCD); err != nil {
		t.Fatal(err)
	}
	if r, n := b.descargar(t, id, "cliente", ""); r.StatusCode != 200 || n != 2*trozoPrueba {
		t.Fatal(r.StatusCode, n)
	}
}

func TestCierreNoConsumeDescargasNiBloqueaSondas(t *testing.T) {
	b := nuevoBanco(t)
	id := b.fichero(t, 55, 1)
	c := b.Drenaje()
	if r, _ := b.descargar(t, "inexistente", "cliente", ""); r.StatusCode != 404 {
		t.Fatal(r.StatusCode)
	}
	if e, err := c.Ejecutar("begin", turnoCD); err != nil || !e.Listo || !e.Cerrado {
		t.Fatal(e, err)
	}
	for _, ruta := range [][2]string{
		{"GET", "/api/download/" + id}, {"GET", "/api/preview/" + id}, {"GET", "/api/zip?ids=" + id},
		{"GET", "/api/download/" + id + "?inline=1"}, {"POST", "/api/upload"}, {"POST", "/api/upload/init"},
		{"GET", "/api/upload/" + id}, {"DELETE", "/api/upload/" + id}, {"PUT", "/api/upload/" + id + "/part/0"},
		{"POST", "/api/upload/" + id + "/complete"},
	} {
		r := b.pedir(t, ruta[0], ruta[1], "cliente", nil)
		r.Body.Close()
		if r.StatusCode != 503 || r.Header.Get("Retry-After") == "" || r.Header.Get("Cache-Control") != "no-store" {
			t.Fatal(ruta, r.StatusCode, r.Header)
		}
	}
	for ruta, estado := range map[string]int{"/healthz": 200, "/api/info/" + id: 200, "/api/drain": 404} {
		r := b.pedir(t, "GET", ruta, "cliente", nil)
		r.Body.Close()
		if r.StatusCode != estado {
			t.Fatal(ruta, r.StatusCode)
		}
	}
	b.asentar(t)
	if b.contador(t, id) != 0 {
		t.Fatal("se consumió la descarga durante el cierre")
	}
	if _, err := c.Ejecutar("resume", turnoCD); err != nil {
		t.Fatal(err)
	}
	if r, n := b.descargar(t, id, "cliente", ""); r.StatusCode != 200 || n != 55 || b.contador(t, id) != 1 {
		t.Fatal(r.StatusCode, n)
	}
}

type respuestaLenta struct {
	*httptest.ResponseRecorder
	dentro, salida chan struct{}
}

func (w *respuestaLenta) Write(p []byte) (int, error) {
	select {
	case <-w.dentro:
	default:
		close(w.dentro)
	}
	<-w.salida
	return w.ResponseRecorder.Write(p)
}

func TestDrenajeEsperaLaEntregaYLaContabilidad(t *testing.T) {
	for _, ruta := range []string{"/api/download/", "/api/zip?ids="} {
		b := nuevoBanco(t)
		id := b.fichero(t, 5000, 2)
		r := httptest.NewRequest("GET", ruta+id, nil)
		if ruta == "/api/download/" {
			r.Header.Set("Range", "bytes=5-")
		}
		w := &respuestaLenta{httptest.NewRecorder(), make(chan struct{}), make(chan struct{})}
		fin := make(chan struct{})
		go func() { b.ServeHTTP(w, r); close(fin) }()
		select {
		case <-w.dentro:
		case <-time.After(3 * time.Second):
			close(w.salida)
			t.Fatal("no empezó a escribir")
		}
		c := b.Drenaje()
		e, err := c.Ejecutar("begin", turnoCD)
		close(w.salida)
		<-fin
		if err != nil || e.Listo || e.Cerrado || !e.Ocupado || b.contador(t, id) != 1 {
			t.Fatal(ruta, e, err, w.Code)
		}
		if v, err := c.Ejecutar("status", turnoCD); err != nil || v.Listo {
			t.Fatal("sin margen para reintentar", v, err)
		}
		b.reloj = b.reloj.Add(16 * time.Second)
		if v, err := c.Ejecutar("status", turnoCD); err != nil || !v.Listo {
			t.Fatal(ruta, v, err)
		}
	}
}

func TestDrenajeEsperaSubidaDirecta(t *testing.T) {
	b := nuevoBanco(t)
	lector, escritor := io.Pipe()
	defer escritor.Close()
	r, err := http.NewRequest("POST", b.http.URL+"/api/upload", lector)
	if err != nil {
		t.Fatal(err)
	}
	r.ContentLength = 2
	r.Header.Set("Cookie", b.cuenta(t, "directo"))
	r.Header.Set("x-filename", "test.bin")
	resultado := b.lanzar(r)
	if _, err := escritor.Write([]byte("a")); err != nil {
		t.Fatal(err)
	}
	esperarA(t, func() bool { e, _ := b.Drenaje().Ejecutar("inspect", ""); return e.Ocupado }, "no vio la subida")
	if e, err := b.Drenaje().Ejecutar("begin", turnoCD); err != nil || e.Listo || e.Cerrado || !e.Ocupado {
		t.Fatal(e, err)
	}
	if _, err := escritor.Write([]byte("b")); err != nil {
		t.Fatal(err)
	}
	escritor.Close()
	if estado := <-resultado; estado != 200 {
		t.Fatal(estado)
	}
	b.asentar(t)
	if e, err := b.Drenaje().Ejecutar("status", turnoCD); err != nil || e.Listo {
		t.Fatal(e, err)
	}
}
