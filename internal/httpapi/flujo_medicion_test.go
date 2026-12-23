package httpapi

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"
)

// Medición optativa de la ruta de E/S compartida por subidas y descargas.
// DOCDROP_ENSAYO_HTTP=1 añade el servidor y el cliente locales. Usar TMPDIR en disco.
// La copia lee un fichero estable mientras se procesan los demás.
func TestMedirFlujo(t *testing.T) {
	raw := os.Getenv("DOCDROP_ENSAYO_MIB")
	if raw == "" {
		t.Skip("define DOCDROP_ENSAYO_MIB para medir E/S sintética")
	}
	mib, err := strconv.Atoi(raw)
	if err != nil || mib < 1 || mib > 1024 {
		t.Fatal("tamaño de ensayo entre 1 y 1024 MiB")
	}
	httpLocal := os.Getenv("DOCDROP_ENSAYO_HTTP") == "1"
	dir := t.TempDir()
	bloque := make([]byte, 1<<20)
	_, _ = rand.NewChaCha8([32]byte{7}).Read(bloque)
	total := int64(mib) << 20
	// Repetir un bloque incompresible mayor que la ventana de gzip.
	contenido := func() io.Reader {
		var origenes []io.Reader
		for range mib {
			origenes = append(origenes, bytes.NewReader(bloque))
		}
		return io.MultiReader(origenes...)
	}
	escribir := func(path string) error {
		f, e := os.Create(path)
		if e != nil {
			return e
		}
		n, e := copiar(context.Background(), f, contenido(), total)
		e = errors.Join(e, f.Close())
		if n != total {
			return fmt.Errorf("subida incompleta: %d", n)
		}
		return e
	}
	leer := func(path string, comprimir bool) error {
		f, e := os.Open(path)
		if e != nil {
			return e
		}
		defer f.Close()
		var out io.Writer = io.Discard
		if comprimir {
			z := gzip.NewWriter(io.Discard)
			out = z
			defer z.Close()
		}
		n, e := copiar(context.Background(), out, io.LimitReader(f, total), total)
		if n != total {
			return fmt.Errorf("lectura incompleta: %d", n)
		}
		return e
	}
	base := filepath.Join(dir, "base")
	if err := escribir(base); err != nil {
		t.Fatal(err)
	}
	for _, n := range []int{1, 3} {
		for _, backup := range []bool{false, true} {
			t.Run(fmt.Sprintf("flujos=%d/copia=%t", n, backup), func(t *testing.T) {
				var bancoHTTP *banco
				var cookie string
				var esperado []byte
				if httpLocal {
					bancoHTTP = nuevoBancoConCuota(t, 2*total*int64(n))
					cookie = bancoHTTP.cuenta(t, "medicion")
					h := sha256.New()
					if _, err := io.Copy(h, contenido()); err != nil {
						t.Fatal(err)
					}
					esperado = h.Sum(nil)
				}
				var writeMs, readMs []float64
				var mu sync.Mutex
				var copia sync.WaitGroup
				if backup {
					ctx, cancel := context.WithCancel(t.Context())
					copia.Add(1)
					go func() {
						defer copia.Done()
						for ctx.Err() == nil {
							if e := leer(base, true); e != nil {
								t.Error(e)
								return
							}
						}
					}()
					defer func() { cancel(); copia.Wait() }()
				}
				for range 8 {
					var grupo sync.WaitGroup
					ids := make([]string, n)
					for i := range n {
						grupo.Add(1)
						go func() {
							defer grupo.Done()
							path := filepath.Join(dir, strconv.Itoa(i))
							var corte time.Time
							inicio := time.Now()
							if httpLocal {
								id, err := bancoHTTP.subirParaMedir(contenido(), total, cookie)
								if err != nil {
									t.Error(err)
									return
								}
								ids[i] = id
								corte = time.Now()
								if err := bancoHTTP.bajarParaMedir(id, total, esperado); err != nil {
									t.Error(err)
									return
								}
							} else {
								if err := escribir(path); err != nil {
									t.Error(err)
									return
								}
								corte = time.Now()
								if err := leer(path, false); err != nil {
									t.Error(err)
									return
								}
							}
							fin := time.Now()
							mu.Lock()
							defer mu.Unlock()
							writeMs = append(writeMs, float64(corte.Sub(inicio))/float64(time.Millisecond))
							readMs = append(readMs, float64(fin.Sub(corte))/float64(time.Millisecond))
						}()
					}
					grupo.Wait()
					if t.Failed() {
						t.FailNow()
					}
					if httpLocal {
						bancoHTTP.asentar(t)
						for _, id := range ids {
							if err := bancoHTTP.almacen.BorrarEntrada(id); err != nil {
								t.Fatal(err)
							}
						}
					}
				}
				if len(writeMs) != 8*n {
					t.Fatal("faltan muestras")
				}
				p95 := func(ms []float64) float64 {
					slices.Sort(ms)
					return ms[(len(ms)*95+99)/100-1]
				}
				t.Logf("http=%t mib=%d flujos=%d copia=%t muestras=%d p95_escritura_ms=%.2f p95_lectura_ms=%.2f",
					httpLocal, mib, n, backup, len(writeMs), p95(writeMs), p95(readMs))
			})
		}
	}
}

func (b *banco) subirParaMedir(datos io.Reader, total int64, cookie string) (string, error) {
	r, err := http.NewRequest("POST", b.http.URL+"/api/upload", datos)
	if err != nil {
		return "", err
	}
	r.ContentLength = total
	r.Header.Set("Cookie", cookie)
	r.Header.Set("x-filename", "ensayo.bin")
	res, err := b.http.Client().Do(r)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var meta struct {
		ID   string
		Size int64
	}
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("subida HTTP %d", res.StatusCode)
	}
	if err := json.NewDecoder(res.Body).Decode(&meta); err != nil {
		return "", err
	}
	if meta.ID == "" || meta.Size != total {
		return "", errors.New("subida incompleta")
	}
	return meta.ID, nil
}

func (b *banco) bajarParaMedir(id string, total int64, esperado []byte) error {
	res, err := b.http.Client().Get(b.http.URL + "/api/download/" + id)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("descarga HTTP %d", res.StatusCode)
	}
	h := sha256.New()
	n, err := io.Copy(h, res.Body)
	if err != nil {
		return err
	}
	if n != total || !bytes.Equal(h.Sum(nil), esperado) {
		return errors.New("contenido descargado distinto del original")
	}
	return nil
}
