package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func fresh(t *testing.T) *Store {
	t.Helper()
	s, err := openStore(filepath.Join(t.TempDir(), "monstera.json"), "")
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func mixed() IngestBundle {
	return IngestBundle{Version: 1, Kind: "bundle", EventKey: "test", ScoutName: "Sam",
		Issues:  []PitIssue{{ID: "fix-1", Title: "Check belt"}},
		Matches: []ScoutingEntry{{ID: "sc-1", TeamNumber: 2064, MatchNumber: 1, Values: map[string]any{"notes": "First match", "auto_scored": 3}}}}
}

func TestImportKapok(t *testing.T) {
	for _, prefix := range []string{"", "scouting_"} {
		d := t.TempDir()
		from := filepath.Join(d, "old.json")
		to := filepath.Join(d, "new.json")
		raw, err := json.Marshal(map[string]any{prefix + "schema": DefaultScoutingSchema(), prefix + "entries": mixed().Matches, "issues": mixed().Issues, "batteries": []string{"do not copy"}})
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(from, raw, 0600); err != nil {
			t.Fatal(err)
		}
		s, err := openStore(to, from)
		if err != nil {
			t.Fatal(err)
		}
		if len(s.state.ScoutingEntries) != 1 || s.state.ScoutingEntries[0].ID != "sc-1" || len(s.state.Issues) != 0 {
			t.Fatal(s.state)
		}
		if _, err = openStore(to, from); err == nil {
			t.Error("overwrote active data")
		}
		if _, err = openStore(from, ""); err == nil {
			t.Error("opened a Kapok file for writing")
		}
		after, err := os.ReadFile(from)
		if err != nil || !bytes.Equal(raw, after) {
			t.Fatal("source changed", err)
		}
	}
}

func TestFailedWriteDoesNotAcknowledge(t *testing.T) {
	s := fresh(t)
	invalid := mixed()
	invalid.Matches[0].ID = ""
	if _, err := s.IngestBundle(invalid, "qr"); err == nil {
		t.Fatal("accepted invalid match")
	}
	path := s.path
	s.path = filepath.Join(path, "impossible.json")
	if _, err := s.IngestBundle(mixed(), "qr"); err == nil {
		t.Fatal("expected write failure")
	}
	if len(s.Snapshot().Issues)+len(s.Snapshot().ScoutingEntries) != 0 {
		t.Fatal("saved partial batch")
	}
	s.path = path
	res, err := s.IngestBundle(mixed(), "lan")
	if err != nil || res.MatchesAdded != 1 || res.IssuesAdded != 1 {
		t.Fatal(res, err)
	}
}

func TestRetryAcrossRestart(t *testing.T) {
	s := fresh(t)
	if _, err := s.IngestBundle(mixed(), "qr"); err != nil {
		t.Fatal(err)
	}
	snap := s.Snapshot()
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/pit/ingest" || r.Method != "POST" {
			t.Error(r.URL, r.Method)
		}
		var bundle IngestBundle
		if err := json.NewDecoder(r.Body).Decode(&bundle); err != nil {
			t.Error(err)
		}
		if len(bundle.Matches) != 0 || len(bundle.Issues) != 1 || bundle.Issues[0].ID != "fix-1" || bundle.ScoutName != "" {
			t.Error("unexpected data", bundle)
		}
		calls++
		if calls == 1 {
			http.Error(w, "offline", 503)
			return
		}
		if calls == 2 {
			io.WriteString(w, `{"issues_added":0}`)
			return
		}
		io.WriteString(w, `{"issues_duplicate":1}`)
	}))
	defer server.Close()
	for i := 0; i < 3; i++ {
		reopened, err := openStore(s.path, "")
		if err != nil {
			t.Fatal(err)
		}
		s = reopened
		_, err = (Kapok{server.URL, s}).SendFixes(context.Background())
		if (err == nil) != (i == 2) {
			t.Fatalf("attempt %d: %v", i, err)
		}
	}
	s, err := openStore(s.path, "")
	if err != nil {
		t.Fatal(err)
	}
	res, err := s.IngestBundle(mixed(), "qr")
	if err != nil || res.IssuesDuplicate != 1 || res.MatchesDuplicate != 1 || len(res.State.Issues) != 0 {
		t.Fatal(res, err)
	}
	if len(snap.Issues) != 1 || len(snap.ScoutingEntries) != 1 {
		t.Fatal("old snapshot mutated")
	}
}

func TestScheduleAndSetup(t *testing.T) {
	s := fresh(t)
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/pit/event" {
			t.Error("unexpected path", r.URL)
		}
		io.WriteString(w, `{"event_key":"test","team_number":2064,"matches":[
            {"match_number":7,"short_label":"Q7","comp_level":"qm","red_teams":["2064"],"blue_teams":["100"]},
            {"match_number":1,"set_number":1,"comp_level":"sf","red_teams":["222"]},
            {"match_number":1,"set_number":2,"comp_level":"sf","red_teams":["333"]}
        ]}`)
	}))
	k := Kapok{remote.URL, s}
	_, err := k.Schedule(context.Background())
	remote.Close()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = k.Schedule(context.Background()); err == nil {
		t.Fatal("offline refresh succeeded")
	}
	s, err = openStore(s.path, "")
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	handler(s, "").ServeHTTP(rec, httptest.NewRequest("GET", "/api/setup", nil))
	var setup Event
	if err := json.Unmarshal(rec.Body.Bytes(), &setup); err != nil {
		t.Fatal(err)
	}
	rows := setup.Schedule
	if len(rows) != 3 || rows[1].Set != 1 || rows[2].Set != 2 ||
		rows[1].Red[0] != "222" || rows[2].Red[0] != "333" {
		t.Fatalf("lost playoff sets in setup: %+v", rows)
	}
	for _, part := range []string{`"kind":"setup"`, `"m":7`, `"r":["2064"]`, `"schema":`, `"event_key":"test"`} {
		if !strings.Contains(rec.Body.String(), part) {
			t.Errorf("missing %s in setup", part)
		}
	}
}

func TestAPI(t *testing.T) {
	s := fresh(t)
	h := handler(s, "")
	call := func(method, path, body string, want int) string {
		t.Helper()
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		if rec.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body)
		}
		return rec.Body.String()
	}
	data, _ := json.Marshal(map[string]any{"bundle": mixed(), "source": "qr"})
	for _, part := range []string{`"matches_added":1`, `"matches_duplicate":1`} {
		if got := call("POST", "/api/ingest", string(data), 200); !strings.Contains(got, part) {
			t.Fatal(got)
		}
	}
	for _, path := range []string{"/api/export.csv", "/api/export.json"} {
		if !strings.Contains(call("GET", path, "", 200), "First match") {
			t.Error("export missing data")
		}
	}
	call("PUT", "/api/schema", `{"name":"Empty","fields":[]}`, 400)
	call("PUT", "/api/schema", `{"name":"Custom","fields":[{"key":"a","label":"Score","type":"counter"}]}`, 200)
	call("DELETE", "/api/entries/sc-1", "", 200)
	call("DELETE", "/api/entries/sc-1", "", 404)
	call("GET", "/api/pit/config", "", 404)
	call("GET", "/scout", "", 200)
}
