package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func (b *banco) ejemplo(t *testing.T, contenido []byte, mime, nombre string, maximo int, cifrado bool) string {
	t.Helper()
	id := b.fichero(t, len(contenido), maximo)
	ruta, _ := b.almacen.RutaBlob(id)
	if err := os.WriteFile(ruta, contenido, 0600); err != nil {
		t.Fatal(err)
	}
	m := b.almacen.LeerMeta(id)
	m.MimeType, m.OriginalName, m.Encrypted = mime, nombre, cifrado
	if err := b.almacen.EscribirMeta(m); err != nil {
		t.Fatal(err)
	}
	return id
}

func (b *banco) previa(t *testing.T, id string, estado int) []byte {
	t.Helper()
	r := b.pedir(t, "GET", "/api/preview/"+id, id, nil)
	defer r.Body.Close()
	cuerpo, err := io.ReadAll(r.Body)
	if err != nil || r.StatusCode != estado || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") ||
		r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("respuesta inesperada %v, %v, %v", r.StatusCode, r.Header, err)
	}
	if b.almacen.TransferenciaReanudada(id, id) {
		t.Fatal("vista previa habilitó una continuación")
	}
	return cuerpo
}

func TestVistaPreviaTexto(t *testing.T) {
	b := nuevoBanco(t)
	texto := "<script>texto</script>" + strings.Repeat("a", maxTexto-23)
	id := b.ejemplo(t, []byte(texto+"ñ!"), "text/plain; charset=utf-8", "Notas.txt", 0, false)
	var res struct {
		Text      string
		Truncated bool
	}
	cuerpo := b.previa(t, id, 200)
	if json.Unmarshal(cuerpo, &res) != nil || res.Text != texto || !res.Truncated || bytes.Contains(cuerpo, []byte("<script>")) {
		t.Fatal("extracto incorrecto")
	}
	if b.contador(t, id) != 0 {
		t.Fatal("leer texto consumió una descarga")
	}
	b.reloj = b.reloj.Add(2 * time.Hour)
	b.previa(t, id, 410)
}

func TestVistaPreviaRechazaContenido(t *testing.T) {
	b := nuevoBanco(t)
	for _, caso := range []struct {
		mime, nombre, contenido string
		limite                  int
		cifrado                 bool
		estado                  int
	}{
		{"text/plain", "x.txt", "secreto", 1, false, 415},
		{"text/plain", "x.txt", "secreto", 0, true, 415},
		{"application/zip", "x.zip", "secreto", 0, true, 415},
		{"image/svg+xml", "x.txt", "secreto", 0, false, 415},
		{"text/html", "x.txt", "secreto", 0, false, 415},
		{"application/octet-stream", "x.bin", "secreto", 0, false, 415},
		{"text/plain", "x.txt", "a\x00secreto", 0, false, 422},
		{"text/plain", "x.txt", "secreto\xff", 0, false, 422},
		{"application/zip", "x.zip", "secreto", 0, false, 422},
	} {
		id := b.ejemplo(t, []byte(caso.contenido), caso.mime, caso.nombre, caso.limite, caso.cifrado)
		resp := b.previa(t, id, caso.estado)
		if bytes.Contains(resp, []byte("secreto")) || b.contador(t, id) != 0 {
			t.Fatalf("respuesta %s", resp)
		}
	}
	b.previa(t, "incorrecto", 404)
}

func TestVistaPreviaZIP(t *testing.T) {
	b := nuevoBanco(t)
	var datos bytes.Buffer
	z := zip.NewWriter(&datos)
	for i := 0; i < 105; i++ {
		w, err := z.CreateHeader(&zip.FileHeader{Name: fmt.Sprintf("viaje/%d.txt", i), Method: zip.Store})
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			if _, err = w.Write(bytes.Repeat([]byte("datos privados"), maxIndice/10)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := z.Create("carpeta/"); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	id := b.ejemplo(t, datos.Bytes(), "application/zip", "Viaje.zip", 1, false)
	var indice listadoZip
	resp := b.previa(t, id, 200)
	if err := json.Unmarshal(resp, &indice); err != nil || indice.Total != 105 || len(indice.Entradas) != 100 ||
		indice.Entradas[0].Nombre != "viaje/0.txt" || indice.Entradas[0].Tamano < maxIndice ||
		bytes.Contains(resp, []byte("datos privados")) {
		t.Fatalf("índice ZIP incorrecto: %v", err)
	}
	if b.contador(t, id) != 0 {
		t.Fatal("el listado contó")
	}
	if res, n := b.descargar(t, id, "otro", ""); res.StatusCode != 200 || n != int64(datos.Len()) {
		t.Fatal("se perdió el último uso")
	}
	b.previa(t, id, http.StatusGone)
}

func TestVistaPreviaPDFNoConsumeUltimoUso(t *testing.T) {
	b := nuevoBanco(t)
	id := b.ejemplo(t, []byte("%PDF-"), "application/pdf", "guia.pdf", 1, false)
	r := b.pedir(t, "GET", "/api/download/"+id+"?inline=1", id, nil)
	io.Copy(io.Discard, r.Body)
	r.Body.Close()
	b.asentar(t)
	if r.StatusCode != 200 || b.contador(t, id) != 0 || b.almacen.TransferenciaReanudada(id, id) {
		t.Fatal("leer PDF gastó una descarga o habilitó un rango gratis")
	}
	if res, _ := b.descargar(t, id, id, ""); res.StatusCode != 200 {
		t.Fatal("se perdió el último uso")
	}
	if res, _ := b.descargar(t, id, id, ""); res.StatusCode != 410 {
		t.Fatal("el enlace no se agotó")
	}
}
