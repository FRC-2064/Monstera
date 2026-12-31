package main

import (
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed all:web/dist
var assets embed.FS

func main() {
	dir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	file := flag.String("data", filepath.Join(dir, "monstera", "monstera.json"), "scouting data file")
	from := flag.String("import", "", "copy Kapok state or scouting JSON into a new data file and exit")
	listen := flag.String("listen", "127.0.0.1:5808", "listen address, use :5808 only on a trusted LAN")
	kapok := flag.String("kapok", "http://127.0.0.1:5806", "Kapok base URL for schedule and fix exchange, or empty to disable")
	flag.Parse()
	s, err := openStore(*file, *from)
	if err != nil {
		log.Fatal(err)
	}
	if *from != "" {
		fmt.Printf("Imported %d records into %s\n", len(s.state.ScoutingEntries), *file)
		return
	}
	log.Printf("Monstera listening on %s with data at %s", *listen, *file)
	server := http.Server{Addr: *listen, Handler: handler(s, strings.TrimRight(*kapok, "/")), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second}
	log.Fatal(server.ListenAndServe())
}

func result(w http.ResponseWriter, value any, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		w.WriteHeader(status)
		value = map[string]string{"error": err.Error()}
	}
	_ = json.NewEncoder(w).Encode(value)
}
func decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20))
	if dec.Decode(dst) != nil || dec.Decode(new(any)) != io.EOF {
		result(w, nil, errors.New("invalid JSON or payload larger than 4 MiB"))
		return false
	}
	return true
}

func handler(s *Store, url string) http.Handler {
	k := Kapok{url, s}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/state", func(w http.ResponseWriter, r *http.Request) {
		result(w, s.Snapshot(), nil)
	})
	mux.HandleFunc("GET /api/setup", func(w http.ResponseWriter, r *http.Request) {
		snap := s.Snapshot()
		result(w, map[string]any{"v": 1, "kind": "setup", "team_number": snap.Team, "event_key": snap.Key, "event_name": snap.Name, "schedule": snap.Schedule, "schema": snap.ScoutingSchema}, nil)
	})
	mux.HandleFunc("POST /api/ingest", func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Bundle IngestBundle `json:"bundle"`
			Source string       `json:"source"`
		}
		if !decode(w, r, &input) {
			return
		}
		res, err := s.IngestBundle(input.Bundle, input.Source)
		result(w, res, err)
	})
	mux.HandleFunc("POST /api/kapok/schedule", func(w http.ResponseWriter, r *http.Request) {
		snap, err := k.Schedule(r.Context())
		result(w, snap, err)
	})
	mux.HandleFunc("POST /api/kapok/fixes", func(w http.ResponseWriter, r *http.Request) {
		snap, err := k.SendFixes(r.Context())
		result(w, snap, err)
	})
	mux.HandleFunc("PUT /api/schema", func(w http.ResponseWriter, r *http.Request) {
		var schema ScoutingSchema
		if !decode(w, r, &schema) {
			return
		}
		snap, err := s.UpdateScoutingSchema(schema)
		result(w, snap, err)
	})
	mux.HandleFunc("DELETE /api/entries/{id}", func(w http.ResponseWriter, r *http.Request) {
		snap, err := s.DeleteScoutingEntry(r.PathValue("id"))
		result(w, snap, err)
	})
	mux.HandleFunc("GET /api/export.csv", func(w http.ResponseWriter, r *http.Request) {
		data, err := s.ExportScoutingCSV()
		if err != nil {
			result(w, nil, err)
			return
		}
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="monstera.csv"`)
		_, _ = w.Write(data)
	})
	mux.HandleFunc("GET /api/export.json", func(w http.ResponseWriter, r *http.Request) {
		snap := s.Snapshot()
		w.Header().Set("Content-Disposition", `attachment; filename="monstera-scouting.json"`)
		result(w, map[string]any{"event_key": snap.Key, "schema": snap.ScoutingSchema, "entries": snap.ScoutingEntries}, nil)
	})
	web, err := fs.Sub(assets, "web/dist")
	if err != nil {
		panic(err)
	}
	files := http.FileServerFS(web)
	for _, path := range []string{"/scout", "/scouting", "/repairs"} {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) { r.URL.Path = "/"; files.ServeHTTP(w, r) })
	}
	mux.Handle("GET /", files)
	return mux
}
