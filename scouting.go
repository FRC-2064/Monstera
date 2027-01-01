package main

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ScoutingFieldType enumerates supported generic schema field controls.
type ScoutingFieldType string

const (
	FieldCounter ScoutingFieldType = "counter"
	FieldToggle  ScoutingFieldType = "toggle"
	FieldRating  ScoutingFieldType = "rating" // 1..5
	FieldSelect  ScoutingFieldType = "select"
	FieldText    ScoutingFieldType = "text"
)

// ScoutingField defines a single configurable scouting metric in a section.
type ScoutingField struct {
	Key     string            `json:"key"`
	Label   string            `json:"label"`
	Section string            `json:"section"` // "Auto", "Teleop", "Endgame", "Notes"
	Type    ScoutingFieldType `json:"type"`
	Options []string          `json:"options,omitempty"` // For FieldSelect
	Points  float64           `json:"points,omitempty"`  // Optional point weight for summary scoring
	Min     int               `json:"min,omitempty"`
	Max     int               `json:"max,omitempty"`
}

// ScoutingSchema defines the year/game-agnostic scouting form configuration.
type ScoutingSchema struct {
	ID      string          `json:"id"`
	Name    string          `json:"name"`
	Version int             `json:"version"`
	Fields  []ScoutingField `json:"fields"`
}

// ScoutingEntry is one scouted robot-match observation ingested via QR or Pit Wi-Fi.
type ScoutingEntry struct {
	ID          string         `json:"id"`
	EventKey    string         `json:"event_key,omitempty"`
	MatchLabel  string         `json:"match_label"`
	CompLevel   string         `json:"comp_level,omitempty"` // "pm", "qm", "sf", "f"
	SetNumber   int            `json:"set_number,omitempty"`
	MatchNumber int            `json:"match_number"`
	TeamNumber  int            `json:"team_number"`
	Alliance    string         `json:"alliance,omitempty"` // "red" | "blue"
	Station     int            `json:"station,omitempty"`  // 1..3
	ScoutName   string         `json:"scout_name,omitempty"`
	SchemaID    string         `json:"schema_id,omitempty"`
	Values      map[string]any `json:"values"`
	CreatedAt   time.Time      `json:"created_at"`
	IngestedAt  time.Time      `json:"ingested_at"`
	Source      string         `json:"source,omitempty"` // "qr" | "lan" | "manual"
}

type PitIssue struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Details   string    `json:"details,omitempty"`
	Category  string    `json:"category"`
	Priority  string    `json:"priority"`
	MatchTag  string    `json:"match_tag,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// IngestBundle is the payload sent from a scout phone (via QR or direct LAN upload) to the scouting laptop.
type IngestBundle struct {
	Version   int             `json:"v"`
	Kind      string          `json:"kind"` // "bundle"
	EventKey  string          `json:"event_key,omitempty"`
	ScoutName string          `json:"scout_name,omitempty"`
	Issues    []PitIssue      `json:"issues,omitempty"`
	Matches   []ScoutingEntry `json:"matches,omitempty"`
}

// IngestResult summarizes how many new vs duplicate tickets and scouting entries were merged.
type IngestResult struct {
	IssuesAdded      int   `json:"issues_added"`
	IssuesDuplicate  int   `json:"issues_duplicate"`
	MatchesAdded     int   `json:"matches_added"`
	MatchesDuplicate int   `json:"matches_duplicate"`
	State            State `json:"state"`
}

// DefaultScoutingSchema returns a clean, year-agnostic FRC match scouting template.
func DefaultScoutingSchema() ScoutingSchema {
	return ScoutingSchema{
		ID:      "frc-generic-v1",
		Name:    "FRC Generic Match Scouting",
		Version: 1,
		Fields: []ScoutingField{
			{Key: "auto_leave", Label: "Left starting zone", Section: "Auto", Type: FieldToggle, Points: 3},
			{Key: "auto_scored", Label: "Auto scored", Section: "Auto", Type: FieldCounter, Points: 5, Min: 0, Max: 30},
			{Key: "auto_missed", Label: "Auto missed", Section: "Auto", Type: FieldCounter, Min: 0, Max: 30},
			{Key: "teleop_scored", Label: "Teleop scored", Section: "Teleop", Type: FieldCounter, Points: 3, Min: 0, Max: 60},
			{Key: "teleop_missed", Label: "Teleop missed", Section: "Teleop", Type: FieldCounter, Min: 0, Max: 60},
			{Key: "teleop_amp_coop", Label: "Bonus / assisted cycles", Section: "Teleop", Type: FieldCounter, Points: 2, Min: 0, Max: 30},
			{Key: "endgame", Label: "Endgame result", Section: "Endgame", Type: FieldSelect, Options: []string{"None", "Parked", "Shallow", "Deep"}},
			{Key: "defense", Label: "Defense effectiveness", Section: "Qualities", Type: FieldRating},
			{Key: "driver_skill", Label: "Driver skill", Section: "Qualities", Type: FieldRating},
			{Key: "broke", Label: "Broke / disabled", Section: "Qualities", Type: FieldToggle},
			{Key: "notes", Label: "Match notes", Section: "Qualities", Type: FieldText},
		},
	}
}

// UpdateScoutingSchema replaces the active scouting schema.
func (s *Store) UpdateScoutingSchema(schema ScoutingSchema) (State, error) {
	schema.Name = strings.TrimSpace(schema.Name)
	if schema.Name == "" {
		return State{}, fmt.Errorf("%w: schema name is required", ErrInvalidInput)
	}
	if len(schema.Fields) == 0 {
		return State{}, fmt.Errorf("%w: schema must include at least one field", ErrInvalidInput)
	}
	seenKeys := make(map[string]struct{}, len(schema.Fields))
	cleaned := make([]ScoutingField, 0, len(schema.Fields))
	for _, f := range schema.Fields {
		f.Key = strings.TrimSpace(f.Key)
		f.Label = strings.TrimSpace(f.Label)
		f.Section = strings.TrimSpace(f.Section)
		if f.Key == "" || f.Label == "" {
			return State{}, fmt.Errorf("every field requires a key and label")
		}
		if _, dup := seenKeys[f.Key]; dup {
			return State{}, fmt.Errorf("duplicate field key %q", f.Key)
		}
		seenKeys[f.Key] = struct{}{}
		if f.Section == "" {
			f.Section = "General"
		}
		if f.Type == "" {
			f.Type = FieldCounter
		}
		switch f.Type {
		case FieldCounter, FieldRating, FieldToggle, FieldText:
		case FieldSelect:
			if len(f.Options) == 0 {
				return State{}, fmt.Errorf("select field %q needs options", f.Key)
			}
		default:
			return State{}, fmt.Errorf("unsupported field type %q", f.Type)
		}
		cleaned = append(cleaned, f)
	}
	if len(cleaned) == 0 {
		return State{}, fmt.Errorf("%w: schema has no valid fields", ErrInvalidInput)
	}
	if schema.ID == "" {
		schema.ID = fmt.Sprintf("sch-%d", time.Now().UnixNano())
	}
	if schema.Version <= 0 {
		schema.Version = 1
	}
	schema.Fields = cleaned

	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.state
	next.ScoutingSchema = schema
	return s.commit(next)
}

// IngestBundle idempotently merges stand-logged pit fix tickets and match scouting entries into State.
func (s *Store) IngestBundle(bundle IngestBundle, source string) (IngestResult, error) {
	if source == "" {
		source = "qr"
	}
	now := time.Now().UTC()

	if bundle.Version != 1 || bundle.Kind != "bundle" || len(bundle.Issues)+len(bundle.Matches) == 0 {
		return IngestResult{}, fmt.Errorf("expected a non-empty BRM1 bundle")
	}
	for _, issue := range bundle.Issues {
		if strings.TrimSpace(issue.ID) == "" || strings.TrimSpace(issue.Title) == "" {
			return IngestResult{}, fmt.Errorf("fix requires an ID and title")
		}
	}
	for _, match := range bundle.Matches {
		if strings.TrimSpace(match.ID) == "" || match.TeamNumber <= 0 {
			return IngestResult{}, fmt.Errorf("match requires an ID and team")
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.state
	next.ScoutingEntries = append([]ScoutingEntry{}, next.ScoutingEntries...)
	existingIssues := make(map[string]struct{}, len(s.state.Issues))
	for _, iss := range s.state.Issues {
		existingIssues[iss.ID] = struct{}{}
	}
	existingMatches := make(map[string]struct{}, len(s.state.ScoutingEntries))
	for _, sc := range s.state.ScoutingEntries {
		existingMatches[sc.ID] = struct{}{}
	}

	for _, id := range s.state.Delivered {
		existingIssues[id] = struct{}{}
	}
	var res IngestResult

	for _, iss := range bundle.Issues {
		iss.Title = strings.TrimSpace(iss.Title)
		if _, dup := existingIssues[iss.ID]; dup {
			res.IssuesDuplicate++
			continue
		}
		if iss.Category == "" {
			iss.Category = "mechanical"
		}
		if iss.Priority == "" {
			iss.Priority = "normal"
		}
		if iss.CreatedAt.IsZero() {
			iss.CreatedAt = now
		}
		existingIssues[iss.ID] = struct{}{}
		next.Issues = append([]PitIssue{iss}, next.Issues...)
		res.IssuesAdded++
	}

	for _, sc := range bundle.Matches {
		if _, dup := existingMatches[sc.ID]; dup {
			res.MatchesDuplicate++
			continue
		}
		if sc.EventKey == "" {
			sc.EventKey = bundle.EventKey
		}
		if sc.ScoutName == "" {
			sc.ScoutName = bundle.ScoutName
		}
		if sc.MatchLabel == "" && sc.MatchNumber > 0 {
			sc.MatchLabel = fmt.Sprintf("Match %d", sc.MatchNumber)
		}
		if sc.Values == nil {
			sc.Values = map[string]any{}
		}
		if sc.CreatedAt.IsZero() {
			sc.CreatedAt = now
		}
		sc.IngestedAt = now
		sc.Source = source
		existingMatches[sc.ID] = struct{}{}
		next.ScoutingEntries = append(next.ScoutingEntries, sc)
		res.MatchesAdded++
	}

	sort.SliceStable(next.ScoutingEntries, func(i, j int) bool {
		if next.ScoutingEntries[i].MatchNumber != next.ScoutingEntries[j].MatchNumber {
			return next.ScoutingEntries[i].MatchNumber > next.ScoutingEntries[j].MatchNumber
		}
		return next.ScoutingEntries[i].IngestedAt.After(next.ScoutingEntries[j].IngestedAt)
	})

	var err error
	res.State, err = s.commit(next)
	return res, err
}

// DeleteScoutingEntry deletes a single scouting record by ID.
func (s *Store) DeleteScoutingEntry(id string) (State, error) {
	s.mu.Lock()
	idx := -1
	for i := range s.state.ScoutingEntries {
		if s.state.ScoutingEntries[i].ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		s.mu.Unlock()
		return State{}, ErrNotFound
	}
	defer s.mu.Unlock()
	next := s.state
	next.ScoutingEntries = append(append([]ScoutingEntry{}, s.state.ScoutingEntries[:idx]...), s.state.ScoutingEntries[idx+1:]...)
	return s.commit(next)
}

// ExportScoutingCSV generates a clean spreadsheet-ready CSV of all ingested scouting records.
func (s *Store) ExportScoutingCSV() ([]byte, error) {
	snap := s.Snapshot()
	fields := snap.ScoutingSchema.Fields

	var buf bytes.Buffer
	w := csv.NewWriter(&buf)

	header := []string{
		"id",
		"event_key",
		"match_label",
		"match_number",
		"team_number",
		"alliance",
		"station",
		"scout_name",
		"source",
		"created_at",
	}
	for _, f := range fields {
		header = append(header, f.Key)
	}
	if err := w.Write(header); err != nil {
		return nil, err
	}

	for _, e := range snap.ScoutingEntries {
		row := []string{
			e.ID,
			e.EventKey,
			e.MatchLabel,
			strconv.Itoa(e.MatchNumber),
			strconv.Itoa(e.TeamNumber),
			e.Alliance,
			strconv.Itoa(e.Station),
			e.ScoutName,
			e.Source,
			e.CreatedAt.UTC().Format(time.RFC3339),
		}
		for _, f := range fields {
			val, ok := e.Values[f.Key]
			if !ok || val == nil {
				row = append(row, "")
			} else {
				row = append(row, fmt.Sprint(val))
			}
		}
		if err := w.Write(row); err != nil {
			return nil, err
		}
	}
	w.Flush()
	return buf.Bytes(), w.Error()
}
