package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

var (
	ErrNotFound     = errors.New("entry not found")
	ErrInvalidInput = errors.New("invalid input")
)

type Match struct {
	Number int      `json:"m"`
	Set    int      `json:"s,omitempty"`
	Level  string   `json:"c"`
	Label  string   `json:"l"`
	Red    []string `json:"r"`
	Blue   []string `json:"b"`
}
type Event struct {
	Team     int     `json:"team_number"`
	Key      string  `json:"event_key"`
	Name     string  `json:"event_name"`
	Schedule []Match `json:"schedule"`
}
type State struct {
	Format string `json:"format"`
	Event
	ScoutingSchema  ScoutingSchema  `json:"scouting_schema"`
	ScoutingEntries []ScoutingEntry `json:"scouting_entries"`
	Issues          []PitIssue      `json:"pending_issues"`
	Delivered       []string        `json:"delivered_ids,omitempty"`
}

// Snapshots share immutable slices. Mutations replace affected slices under mu.
type Store struct {
	mu    sync.Mutex
	path  string
	state State
}

func openStore(path, importPath string) (*Store, error) {
	s := &Store{path: path, state: State{Format: "monstera-v1", Event: Event{Team: 2064, Schedule: []Match{}}, ScoutingSchema: DefaultScoutingSchema(), ScoutingEntries: []ScoutingEntry{}, Issues: []PitIssue{}}}
	raw, err := os.ReadFile(path)
	if err == nil {
		if importPath != "" {
			return nil, errors.New("import requires a new destination. Choose another -data file")
		}
		s.state = State{}
		if err = json.Unmarshal(raw, &s.state); err != nil {
			return nil, err
		}
		if s.state.Format != "monstera-v1" || len(s.state.ScoutingSchema.Fields) == 0 {
			return nil, errors.New("invalid scouting file")
		}
		if s.state.Schedule == nil {
			s.state.Schedule = []Match{}
		}
		if s.state.ScoutingEntries == nil {
			s.state.ScoutingEntries = []ScoutingEntry{}
		}
		if s.state.Issues == nil {
			s.state.Issues = []PitIssue{}
		}
		return s, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if importPath != "" {
		// Only copy scouting fields from a Kapok state file or legacy export.
		var old struct {
			Schema        ScoutingSchema  `json:"scouting_schema"`
			Entries       []ScoutingEntry `json:"scouting_entries"`
			ExportSchema  ScoutingSchema  `json:"schema"`
			ExportEntries []ScoutingEntry `json:"entries"`
			Key           string          `json:"event_key"`
		}
		raw, err = os.ReadFile(importPath)
		if err != nil {
			return nil, err
		}
		if err = json.Unmarshal(raw, &old); err != nil {
			return nil, err
		}
		if len(old.Schema.Fields) == 0 {
			old.Schema, old.Entries = old.ExportSchema, old.ExportEntries
		}
		if len(old.Schema.Fields) == 0 {
			return nil, errors.New("no scouting form in import")
		}
		s.state.ScoutingSchema = old.Schema
		s.state.ScoutingEntries = append([]ScoutingEntry{}, old.Entries...)
		s.state.Key = old.Key
	}
	_, err = s.commit(s.state)
	return s, err
}

func (s *Store) Snapshot() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

// commit must be called under the store lock or before serving requests.
func (s *Store) commit(next State) (State, error) {
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return State{}, err
	}
	f, err := os.CreateTemp(dir, ".monstera-*")
	if err != nil {
		return State{}, err
	}
	defer os.Remove(f.Name())
	if err = json.NewEncoder(f).Encode(next); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), s.path)
	}
	if err != nil {
		return State{}, fmt.Errorf("save scouting data: %w", err)
	}
	if directory, openErr := os.Open(dir); openErr == nil {
		_ = directory.Sync()
		_ = directory.Close()
	}
	s.state = next
	return next, nil
}
