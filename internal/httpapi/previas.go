package httpapi

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Ulzuhan/docdrop/internal/store"
)

const (
	maxTexto   = 32 << 10
	maxIndice  = 512 << 10
	maxNombres = 100
)

// GET /api/preview/{id}. Sólo JSON, nunca un documento ejecutable. La ruta
// inline existente sirve imágenes, audio, vídeo y PDF. Usarla para texto o
// ZIP iniciaría una descarga con cargo al límite.
func (s *Server) vistaPrevia(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if res := s.limites.Permitir("preview:"+IPCliente(r), 60, time.Minute); !res.Permitido {
		demasiadas(w, res)
		return
	}
	id, _ := s.almacen.ResolveLink(r.PathValue("id"))
	if id == "" {
		responderNoDisponible(w, store.ErrNoEncontrado)
		return
	}
	disponible, err := s.almacen.Reclamar(id, false)
	if err != nil {
		responderNoDisponible(w, err)
		return
	}
	defer disponible.Hecho(false)
	meta := disponible.Meta
	tipo, _, _ := strings.Cut(meta.MimeType, ";")
	tipo = strings.ToLower(strings.TrimSpace(tipo))
	nombre := strings.ToLower(meta.OriginalName)
	generico := tipo == "application/octet-stream" || tipo == ""
	esZip := tipo == "application/zip" || tipo == "application/x-zip-compressed" ||
		(generico && strings.HasSuffix(nombre, ".zip"))
	// Un texto corto podría caber entero en el extracto. Si el remitente
	// fijó un límite, sólo se muestra desde la copia descargada en local.
	esTexto := meta.MaxDownloads == 0 && (tipo == "text/plain" ||
		(generico && strings.HasSuffix(nombre, ".txt")))
	if meta.Encrypted || !(esZip || esTexto) {
		errorJSON(w, http.StatusUnsupportedMediaType, "Preview unavailable")
		return
	}
	ruta, _ := s.almacen.RutaBlob(id)
	f, err := os.Open(ruta)
	if err != nil {
		responderNoDisponible(w, store.ErrNoEncontrado)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() != meta.Size {
		errorJSON(w, http.StatusUnprocessableEntity, "Preview unavailable")
		return
	}
	if esZip {
		if indice, ok := indiceZip(f, info.Size()); ok {
			escribirJSON(w, http.StatusOK, indice)
			return
		}
	} else if texto, ok := extracto(f, info.Size()); ok {
		escribirJSON(w, http.StatusOK, map[string]any{"text": texto, "truncated": info.Size() > maxTexto})
		return
	}
	errorJSON(w, http.StatusUnprocessableEntity, "Preview unavailable")
}

func extracto(r io.Reader, tamano int64) (string, bool) {
	b := make([]byte, min(tamano, maxTexto))
	if _, err := io.ReadFull(r, b); err != nil {
		return "", false
	}
	// No cortar a mitad de un carácter ni convertir binarios en texto.
	if tamano > maxTexto {
		start := len(b) - 1
		for start > len(b)-utf8.UTFMax && !utf8.RuneStart(b[start]) {
			start--
		}
		if !utf8.FullRune(b[start:]) {
			b = b[:start]
		}
	}
	if !utf8.Valid(b) || bytes.IndexByte(b, 0) >= 0 {
		return "", false
	}
	return strings.TrimPrefix(string(b), "\ufeff"), true
}

type entradaPrevia struct {
	Nombre string `json:"name"`
	Tamano uint64 `json:"size"`
}

type listadoZip struct {
	Entradas []entradaPrevia `json:"entries"`
	Total    int             `json:"total"`
}

// El directorio central está al final. Pasar sólo una ventana a archive/zip
// acota tanto las lecturas como sus reservas de memoria aunque el ZIP mida
// varios GB o declare millones de entradas. Nunca abrimos ni extraemos datos.
func indiceZip(r io.ReaderAt, tamano int64) (listadoZip, bool) {
	n := min(tamano, maxIndice)
	z, err := zip.NewReader(io.NewSectionReader(r, tamano-n, n), n)
	if err != nil || len(z.File) > 4096 {
		return listadoZip{}, false
	}
	lista := listadoZip{Entradas: make([]entradaPrevia, 0, min(len(z.File), maxNombres))}
	for _, f := range z.File {
		if f.FileInfo().IsDir() {
			continue
		}
		lista.Total++
		if len(lista.Entradas) == maxNombres {
			continue
		}
		if len(f.Name) == 0 || len(f.Name) > 1024 || !utf8.ValidString(f.Name) || f.UncompressedSize64 > 1<<53-1 {
			return listadoZip{}, false
		}
		lista.Entradas = append(lista.Entradas, entradaPrevia{f.Name, f.UncompressedSize64})
	}
	return lista, true
}
