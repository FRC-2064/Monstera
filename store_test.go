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
	call("GET", "/repairs", "", 200)
}

func TestScopedAndLegacyMixedIngest(t *testing.T) {
	s := fresh(t)

	// Invalid issue in a mixed bundle must reject the entire batch atomically.
	badMixed := mixed()
	badMixed.Issues[0].Title = "   "
	if _, err := s.IngestBundle(badMixed, "qr"); err == nil {
		t.Fatal("accepted mixed bundle with blank issue title")
	}
	if snap := s.Snapshot(); len(snap.ScoutingEntries) != 0 || len(snap.Issues) != 0 {
		t.Fatalf("partial mixed ingest persisted: %+v", snap)
	}

	// Match-only transfer leaves pending repairs empty and does not call Kapok.
	matchOnly := IngestBundle{
		Version:   1,
		Kind:      "bundle",
		EventKey:  "test",
		ScoutName: "Alex",
		Matches: []ScoutingEntry{
			{ID: "sc-only-1", TeamNumber: 2064, MatchNumber: 2, Values: map[string]any{"auto_scored": 4}},
		},
	}
	res, err := s.IngestBundle(matchOnly, "qr")
	if err != nil || res.MatchesAdded != 1 || res.IssuesAdded != 0 || len(res.State.Issues) != 0 {
		t.Fatalf("match-only ingest failed: %+v %v", res, err)
	}

	kapokCalls := 0
	var seenBundles []IngestBundle
	kapokServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		kapokCalls++
		var bundle IngestBundle
		if err := json.NewDecoder(r.Body).Decode(&bundle); err != nil {
			t.Error(err)
		}
		if len(bundle.Matches) != 0 {
			t.Errorf("match observations leaked to pit API: %+v", bundle.Matches)
		}
		seenBundles = append(seenBundles, bundle)
		_ = json.NewEncoder(w).Encode(map[string]int{"issues_added": len(bundle.Issues), "issues_duplicate": 0})
	}))
	defer kapokServer.Close()

	// No pending fixes: SendFixes should not hit Kapok.
	if _, err := (Kapok{kapokServer.URL, s}).SendFixes(context.Background()); err != nil {
		t.Fatal(err)
	}
	if kapokCalls != 0 {
		t.Fatalf("expected 0 Kapok calls when only matches exist, got %d", kapokCalls)
	}

	// Repair-only transfer queues issue without touching match records.
	repairOnly := IngestBundle{
		Version: 1,
		Kind:    "bundle",
		Issues:  []PitIssue{{ID: "iss-only-1", Title: "Tighten climber chain", Category: "mechanical", Priority: "high"}},
	}
	res, err = s.IngestBundle(repairOnly, "lan")
	if err != nil || res.IssuesAdded != 1 || res.MatchesAdded != 0 || len(res.State.ScoutingEntries) != 1 {
		t.Fatalf("repair-only ingest failed: %+v %v", res, err)
	}

	// Legacy mixed transfer adds both new match and new issue atomically.
	res, err = s.IngestBundle(mixed(), "qr")
	if err != nil || res.MatchesAdded != 1 || res.IssuesAdded != 1 || len(res.State.ScoutingEntries) != 2 || len(res.State.Issues) != 2 {
		t.Fatalf("legacy mixed ingest failed: %+v %v", res, err)
	}

	// SendFixes sends only the 2 issues, never the 2 matches.
	snap, err := (Kapok{kapokServer.URL, s}).SendFixes(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if kapokCalls != 1 || len(seenBundles) != 1 || len(seenBundles[0].Issues) != 2 || len(seenBundles[0].Matches) != 0 {
		t.Fatalf("unexpected Kapok payload: calls=%d bundles=%+v", kapokCalls, seenBundles)
	}
	if len(snap.Issues) != 0 || len(snap.Delivered) != 2 || len(snap.ScoutingEntries) != 2 {
		t.Fatalf("unexpected state after send: %+v", snap)
	}

	// Re-scanning the legacy mixed bundle after delivery must deduplicate both match and delivered issue.
	res, err = s.IngestBundle(mixed(), "qr")
	if err != nil || res.MatchesAdded != 0 || res.MatchesDuplicate != 1 || res.IssuesAdded != 0 || res.IssuesDuplicate != 1 || len(res.State.Issues) != 0 {
		t.Fatalf("duplicate mixed ingest after delivery failed: %+v %v", res, err)
	}
}

func TestSendFixesRetainsNewlyIngestedRepair(t *testing.T) {
	s := fresh(t)
	if _, err := s.IngestBundle(IngestBundle{
		Version: 1,
		Kind:    "bundle",
		Issues:  []PitIssue{{ID: "fix-early", Title: "Replace intake belt"}},
	}, "qr"); err != nil {
		t.Fatal(err)
	}

	// While SendFixes is in flight, a second repair arrives on the laptop.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := s.IngestBundle(IngestBundle{
			Version: 1,
			Kind:    "bundle",
			Issues:  []PitIssue{{ID: "fix-late", Title: "Check CAN wire"}},
		}, "lan"); err != nil {
			t.Error(err)
		}
		_, _ = io.WriteString(w, `{"issues_added":1,"issues_duplicate":0}`)
	}))
	defer server.Close()

	snap, err := (Kapok{server.URL, s}).SendFixes(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Delivered) != 1 || snap.Delivered[0] != "fix-early" {
		t.Fatalf("expected only fix-early delivered, got %+v", snap.Delivered)
	}
	if len(snap.Issues) != 1 || snap.Issues[0].ID != "fix-late" {
		t.Fatalf("expected fix-late retained pending, got %+v", snap.Issues)
	}
}

func TestDisabledKapokPreservesQueue(t *testing.T) {
	s := fresh(t)
	if _, err := s.IngestBundle(IngestBundle{
		Version: 1,
		Kind:    "bundle",
		Issues:  []PitIssue{{ID: "fix-offline", Title: "Check battery strap"}},
	}, "qr"); err != nil {
		t.Fatal(err)
	}
	if _, err := (Kapok{"", s}).SendFixes(context.Background()); err == nil {
		t.Fatal("expected error when Kapok is disabled")
	}
	if len(s.Snapshot().Issues) != 1 {
		t.Fatal("pending repair lost when Kapok disabled")
	}
}
