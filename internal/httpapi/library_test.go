package httpapi

import (
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/Ulzuhan/docdrop/internal/auth"
	"github.com/Ulzuhan/docdrop/internal/store"
)

func (b *banco) owned(t *testing.T, h map[string]string, limit int) *store.Meta {
	t.Helper()
	id := b.fichero(t, 256, limit)
	m := b.almacen.LeerMeta(id)
	m.Owner = "user:" + b.sesiones.UsuarioDe(strings.TrimPrefix(h["cookie"], auth.CookieSesion+"="))
	m.UploadedBy = "private label"
	if err := b.almacen.EscribirMeta(m); err != nil {
		t.Fatal(err)
	}
	return m
}

func (b *banco) expectJSON(t *testing.T, code int, method, path string, h map[string]string, body any) map[string]any {
	t.Helper()
	got, data := b.json(t, method, path, h, body)
	if got != code {
		t.Fatalf("%s %s = %d, want %d: %v", method, path, got, code, data)
	}
	return data
}

func exclude(t *testing.T, data any, words ...string) {
	t.Helper()
	payload, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	for _, word := range words {
		if strings.Contains(string(payload), word) {
			t.Fatalf("unexpected %q in %s", word, payload)
		}
	}
}

func TestLibraryIsolation(t *testing.T) {
	b := nuevoBanco(t)
	ana := map[string]string{"cookie": b.cuenta(t, "ana")}
	bob := map[string]string{"cookie": b.cuenta(t, "bob")}
	marker := accountMarker(b.sesiones.UsuarioDe(strings.TrimPrefix(ana["cookie"], auth.CookieSesion+"=")))
	changed := map[string]string{"cookie": bob["cookie"], "X-DocDrop-Account": marker}
	b.expectJSON(t, 401, "GET", "/api/library", changed, nil)
	b.expectJSON(t, 401, "POST", "/api/guest-links", changed, map[string]any{"ttlHours": 1})
	b.expectJSON(t, 401, "POST", "/api/upload/init", changed, map[string]any{"size": 1})
	b.expectJSON(t, 401, "GET", "/api/library", map[string]string{"X-DocDrop-Account": marker}, nil)
	ana["X-DocDrop-Account"] = marker
	legacy := b.owned(t, ana, 1)
	f := b.owned(t, ana, 0)
	other := b.owned(t, bob, 0)
	orphan := b.fichero(t, 256, 0)
	req := b.expectJSON(t, 201, "POST", "/api/guest-links", ana, map[string]any{"label": "Test", "ttlHours": 1})["link"].(map[string]any)
	token := req["token"].(string)
	if err := b.almacen.SetOrigin(f.ID, token); err != nil {
		t.Fatal(err)
	}
	fav := "/api/files/" + f.ID + "/favorite"
	yes := map[string]any{"favorite": true}
	b.expectJSON(t, 401, "GET", "/api/library", nil, nil)
	b.expectJSON(t, 401, "PUT", fav, nil, yes)
	b.expectJSON(t, 404, "PUT", fav, bob, yes)
	b.expectJSON(t, 400, "PUT", fav, ana, map[string]any{"favorite": "true"})
	foreign := map[string]string{"cookie": ana["cookie"], "Origin": "https://example.invalid"}
	b.expectJSON(t, 403, "PUT", fav, foreign, yes)
	b.expectJSON(t, 403, "DELETE", "/api/files/"+f.ID, foreign, nil)
	b.expectJSON(t, 403, "POST", "/api/guest-links", foreign, yes)
	b.expectJSON(t, 403, "DELETE", "/api/guest-links/"+token, foreign, nil)
	b.expectJSON(t, 200, "PUT", fav, ana, yes)
	b.expectJSON(t, 200, "DELETE", "/api/guest-links/"+token, ana, nil)
	response := b.expectJSON(t, 200, "GET", "/api/library", ana, nil)
	exclude(t, response, other.ID, orphan, token, "owner")
	files := response["files"].([]any)
	if len(files) != 2 {
		t.Fatal(response)
	}
	for _, item := range files {
		entry := item.(map[string]any)
		if entry["id"] == f.ID {
			if entry["favorite"] != true || entry["requestId"] != req["requestId"] || entry["origin"] != "received" {
				t.Fatal(entry)
			}
		} else if entry["id"] != legacy.ID || entry["origin"] != nil || entry["favorite"] != nil {
			t.Fatal(entry)
		}
	}
	exclude(t, b.expectJSON(t, 200, "GET", "/api/info/"+f.ID, nil, nil), "favorite", "requestId", `"origin":`, token)
	exclude(t, b.expectJSON(t, 200, "GET", "/api/files", ana, nil), "favorite", "requestId", `"origin":`, token)
	exclude(t, b.expectJSON(t, 200, "GET", "/api/library", bob, nil), f.ID, legacy.ID, orphan)
	b.descargar(t, legacy.ID, "", "")
	b.expectJSON(t, 404, "PUT", "/api/files/"+legacy.ID+"/favorite", ana, yes)
	snapshot := b.expectJSON(t, 200, "GET", "/api/library", ana, nil)
	history := snapshot["history"].([]any)
	if len(history) != 1 || history[0].(map[string]any)["burnedReason"] != "exhausted" {
		t.Fatal(snapshot)
	}
	b.reloj = b.reloj.Add(2 * time.Hour)
	b.Barrer()
	if history = b.expectJSON(t, 200, "GET", "/api/library", ana, nil)["history"].([]any); len(history) != 2 {
		t.Fatal(history)
	}
	b.reloj = b.reloj.Add(8 * 24 * time.Hour)
	ana["cookie"] = b.cuenta(t, "ana")
	if history = b.expectJSON(t, 200, "GET", "/api/library", ana, nil)["history"].([]any); len(history) != 0 {
		t.Fatal(history)
	}
}

func TestLinkPolicy(t *testing.T) {
	b := nuevoBanco(t)
	ana := map[string]string{"cookie": b.cuenta(t, "ana")}
	bob := map[string]string{"cookie": b.cuenta(t, "bob")}
	f := b.owned(t, ana, 3)
	path := "/api/files/" + f.ID + "/policy"
	change := map[string]any{"ttlHours": 6, "maxDownloads": 2, "ifExpiresAt": f.ExpiresAt, "ifMaxDownloads": 3}
	b.expectJSON(t, 401, "PUT", path, nil, change)
	b.expectJSON(t, 404, "PUT", path, bob, change)
	b.expectJSON(t, 403, "PUT", path, map[string]string{"cookie": ana["cookie"], "sec-fetch-site": "same-site"}, change)
	b.expectJSON(t, 400, "PUT", path, ana, map[string]any{"maxDownloads": -1})
	b.expectJSON(t, 409, "PUT", path, ana, change) // cannot extend a legacy file
	if err := b.almacen.SetOrigin(f.ID, "guest"); err != nil {
		t.Fatal(err)
	}
	b.expectJSON(t, 409, "PUT", path, ana, change)
	if err := b.almacen.SetOrigin(f.ID, ""); err != nil {
		t.Fatal(err)
	}
	lease, err := b.almacen.Reclamar(f.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	b.expectJSON(t, 409, "PUT", path, ana, change)
	if err = lease.Hecho(true); err != nil {
		t.Fatal(err)
	}
	for _, v := range []any{-1, 0.5, "6", 10001, nil} {
		change["maxDownloads"] = v
		b.expectJSON(t, 400, "PUT", path, ana, change)
	}
	change["maxDownloads"] = 1
	b.expectJSON(t, 409, "PUT", path, ana, change)
	change["maxDownloads"] = 2
	b.expectJSON(t, 200, "PUT", path, ana, change)
	b.expectJSON(t, 409, "PUT", path, ana, change) // stale tab
	updated := b.almacen.LeerMeta(f.ID)
	if updated.DownloadCount != 1 || updated.MaxDownloads != 2 || updated.ExpiresAt != b.reloj.Add(6*time.Hour).UnixMilli() {
		t.Fatal(updated)
	}
	b.descargar(t, f.ID, "", "")
	change["ifExpiresAt"] = updated.ExpiresAt
	change["ifMaxDownloads"] = 2
	change["maxDownloads"] = 0
	b.expectJSON(t, 404, "PUT", path, ana, change)
	if !b.almacen.LeerMeta(f.ID).EsLapida() {
		t.Fatal("resurrected")
	}
}

func TestBundleCapabilities(t *testing.T) {
	b := nuevoBanco(t)
	ana := map[string]string{"cookie": b.cuenta(t, "ana")}
	bob := map[string]string{"cookie": b.cuenta(t, "bob")}
	foreign := map[string]string{"cookie": ana["cookie"], "Origin": "https://example.invalid"}
	x, y, z := b.owned(t, ana, 1), b.owned(t, ana, 0), b.owned(t, ana, 0)
	z.Encrypted = true
	z.OriginalName = "encrypted"
	if err := b.almacen.EscribirMeta(z); err != nil {
		t.Fatal(err)
	}
	other := b.owned(t, bob, 0)
	const path = "/api/bundles"
	body := map[string]any{"ids": []string{x.ID, y.ID, z.ID}, "ttlHours": 6}
	b.expectJSON(t, 401, "GET", path, nil, nil)
	b.expectJSON(t, 401, "POST", path, nil, body)
	b.expectJSON(t, 403, "POST", path, foreign, body)
	b.expectJSON(t, 404, "POST", path, bob, body)
	b.expectJSON(t, 400, "POST", path, ana, map[string]any{"ids": []string{x.ID}, "ttlHours": 6})
	for _, id := range []string{x.ID, other.ID} {
		b.expectJSON(t, 404, "POST", path, ana, map[string]any{"ids": []string{x.ID, id}, "ttlHours": 1})
	}
	set := b.expectJSON(t, 201, "POST", path, ana, body)
	key := set["key"].(string)
	if len(key) != 64 || int64(set["expiresAt"].(float64)) != x.ExpiresAt {
		t.Fatal(set)
	}
	exclude(t, b.expectJSON(t, 200, "GET", path, bob, nil), key, x.ID)
	if len(b.expectJSON(t, 200, "GET", path, ana, nil)["bundles"].([]any)) != 1 {
		t.Fatal("owner listing")
	}
	manifest := "/api/s/" + key
	public := b.expectJSON(t, 200, "GET", manifest, nil, nil)
	exclude(t, public, x.ID, y.ID, z.ID, key, x.UploadedBy, x.Owner, "owner", "requestId", "uploadedBy")
	files := public["files"].([]any)
	if len(files) != 3 || files[2].(map[string]any)["encrypted"] != true {
		t.Fatal(public)
	}
	first, second, third := files[0].(map[string]any)["id"].(string), files[1].(map[string]any)["id"].(string), files[2].(map[string]any)["id"].(string)
	exclude(t, b.expectJSON(t, 200, "GET", "/api/info/"+first, nil, nil), x.ID, key, second, third, x.UploadedBy)
	b.expectJSON(t, 404, "GET", "/api/s/"+first[1:], nil, nil)
	b.expectJSON(t, 404, "GET", "/api/info/x"+key, nil, nil)
	b.expectJSON(t, 400, "GET", "/api/zip?ids="+second+","+third, nil, nil)
	if res, n := b.descargar(t, first, "", ""); res.StatusCode != 200 || n != 256 {
		t.Fatal(res.StatusCode, n)
	}
	b.expectJSON(t, 410, "GET", "/api/info/"+x.ID, nil, nil)
	remaining := b.expectJSON(t, 200, "GET", manifest, nil, nil)["files"].([]any)
	if remaining[0] != nil || remaining[1].(map[string]any)["id"] != second {
		t.Fatal(remaining)
	}
	res := b.pedir(t, "GET", "/api/zip?ids="+second+","+y.ID, "", nil)
	io.Copy(io.Discard, res.Body)
	res.Body.Close()
	b.asentar(t)
	if res.StatusCode != 200 || b.almacen.LeerMeta(y.ID).DownloadCount != 1 {
		t.Fatal("alias charged twice")
	}
	b.expectJSON(t, 404, "DELETE", path+"/"+key, bob, nil)
	b.expectJSON(t, 403, "DELETE", path+"/"+key, foreign, nil)
	b.expectJSON(t, 200, "DELETE", path+"/"+key, ana, nil)
	b.expectJSON(t, 404, "GET", manifest, nil, nil)
	for _, route := range []string{"info", "download", "preview"} {
		b.expectJSON(t, 404, "GET", "/api/"+route+"/"+second, nil, nil)
	}
	b.expectJSON(t, 400, "GET", "/api/zip?ids="+second, nil, nil)
	b.expectJSON(t, 200, "GET", "/api/info/"+y.ID, nil, nil)
	if b.almacen.LeerMeta(z.ID).DownloadCount != 0 {
		t.Fatal("encrypted member charged")
	}
}

func TestBundleExpiresIndependently(t *testing.T) {
	b := nuevoBanco(t)
	ana := map[string]string{"cookie": b.cuenta(t, "ana")}
	x, y := b.owned(t, ana, 0), b.owned(t, ana, 0)
	x.ExpiresAt = b.reloj.Add(12 * time.Hour).UnixMilli()
	if err := b.almacen.EscribirMeta(x); err != nil {
		t.Fatal(err)
	}
	set, err := b.almacen.NewBundle(x.Owner, []string{x.ID, y.ID}, 1)
	if err != nil {
		t.Fatal(err)
	}
	alias := set.Alias(0)
	if id, until := b.almacen.ResolveLink(alias); id != x.ID || until != set.Expires {
		t.Fatal(id, until)
	}
	b.reloj = b.reloj.Add(61 * time.Minute)
	if id, _ := b.almacen.ResolveLink(alias); id != "" {
		t.Fatal("child survived expiry")
	}
	b.expectJSON(t, 404, "GET", "/api/s/"+set.Key, nil, nil)
	b.expectJSON(t, 200, "GET", "/api/info/"+x.ID, nil, nil)
	b.Barrer()
	if len(b.almacen.Bundles(x.Owner)) != 0 {
		t.Fatal("expired link listed")
	}
}

func TestLibraryConditionalRefresh(t *testing.T) {
	b := nuevoBanco(t)
	headers := map[string]string{"cookie": b.cuenta(t, "ana")}
	f := b.owned(t, headers, 2)
	read := func(expected int) {
		t.Helper()
		r := b.pedir(t, "GET", "/api/library", "", headers)
		body, _ := io.ReadAll(r.Body)
		r.Body.Close()
		b.asentar(t)
		tag := r.Header.Get("ETag")
		if r.StatusCode != expected || tag == "" || r.Header.Get("X-DocDrop-Now") == "" || r.Header.Get("Cache-Control") != "private, no-store" {
			t.Fatal(r.StatusCode, r.Header)
		}
		if expected == 304 && (len(body) > 0 || tag != headers["If-None-Match"]) {
			t.Fatal("conditional response included data or wrong revision")
		}
		if expected == 200 && (len(body) == 0 || tag == headers["If-None-Match"]) {
			t.Fatal("mutation was missed")
		}
		headers["If-None-Match"] = tag
	}
	read(200)
	b.reloj = b.reloj.Add(20 * time.Second)
	read(304)
	other := map[string]string{"cookie": b.cuenta(t, "noa"), "If-None-Match": headers["If-None-Match"]}
	exclude(t, b.expectJSON(t, 200, "GET", "/api/library", other, nil), f.ID)
	b.expectJSON(t, 401, "GET", "/api/library", map[string]string{"If-None-Match": headers["If-None-Match"]}, nil)
	if err := b.almacen.Favorite(f.ID, f.Owner, true); err != nil {
		t.Fatal(err)
	}
	read(200)
	read(304)
	b.descargar(t, f.ID, "", "")
	read(200)
	f = b.almacen.LeerMeta(f.ID)
	f.ExpiresAt = b.reloj.Add(10 * time.Second).UnixMilli()
	if err := b.almacen.EscribirMeta(f); err != nil {
		t.Fatal(err)
	}
	read(200)
	b.reloj = b.reloj.Add(12 * time.Second)
	read(200)
	read(304)
	if err := b.almacen.DeleteOwned(f.ID, f.Owner); err != nil {
		t.Fatal(err)
	}
	read(200)
}

func TestClosedGuestCannotFallbackToPersonalAccount(t *testing.T) {
	b := nuevoBanco(t)
	cookie := b.cuenta(t, "ana")
	closed := b.enlaceInvitado(t, "other")
	b.invitados.Revocar(closed)
	headers := map[string]string{"cookie": cookie, auth.CabeceraInvitado: closed}
	for _, url := range []string{"/api/upload", "/api/upload/init"} {
		b.expectJSON(t, 401, "POST", url, headers, map[string]any{"filename": "closed.txt", "size": 12})
	}
	if len(b.almacen.ListarMeta()) != 0 {
		t.Fatal("a failed invitation created a private transfer")
	}
}
