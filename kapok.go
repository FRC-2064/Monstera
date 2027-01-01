package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

type Kapok struct {
	URL   string
	Store *Store
}

func (k Kapok) request(ctx context.Context, method, path string, body io.Reader, out any) error {
	if k.URL == "" {
		return errors.New("Kapok integration is disabled")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, k.URL+path, body)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return errors.New("Kapok is unavailable. Check the pit connection and try again")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Kapok returned %s", resp.Status)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(out)
}

func (k Kapok) Schedule(ctx context.Context) (State, error) {
	var event struct {
		Team    int    `json:"team_number"`
		Key     string `json:"event_key"`
		Name    string `json:"event_name"`
		Matches []struct {
			Number int      `json:"match_number"`
			Set    int      `json:"set_number"`
			Level  string   `json:"comp_level"`
			Label  string   `json:"short_label"`
			Red    []string `json:"red_teams"`
			Blue   []string `json:"blue_teams"`
		} `json:"matches"`
	}
	if err := k.request(ctx, "GET", "/api/pit/event", nil, &event); err != nil {
		return State{}, err
	}
	if event.Key == "" || event.Team <= 0 || len(event.Matches) == 0 {
		return State{}, errors.New("Kapok has no schedule yet. The saved schedule is unchanged")
	}
	next := Event{Team: event.Team, Key: event.Key, Name: event.Name}
	for _, m := range event.Matches {
		next.Schedule = append(next.Schedule, Match{
			Number: m.Number, Set: m.Set, Level: m.Level, Label: m.Label,
			Red: append([]string{}, m.Red...), Blue: append([]string{}, m.Blue...),
		})
	}
	s := k.Store
	s.mu.Lock()
	defer s.mu.Unlock()
	snapshot := s.state
	snapshot.Event = next
	return s.commit(snapshot)
}

// Send only repair tickets. Stable IDs make retry safe if the remote write
// succeeds but we lose its response before updating our local queue.
func (k Kapok) SendFixes(ctx context.Context) (State, error) {
	s := k.Store
	snap := s.Snapshot()
	if len(snap.Issues) == 0 {
		return snap, nil
	}
	batch, err := json.Marshal(IngestBundle{Version: 1, Kind: "bundle", Issues: snap.Issues})
	if err != nil {
		return State{}, err
	}
	var receipt struct {
		Added     int `json:"issues_added"`
		Duplicate int `json:"issues_duplicate"`
	}
	if err = k.request(ctx, "POST", "/api/pit/ingest", bytes.NewReader(batch), &receipt); err != nil {
		return State{}, err
	}
	if receipt.Added+receipt.Duplicate != len(snap.Issues) {
		return State{}, errors.New("Kapok did not confirm all fixes. Retry to finish")
	}
	sent := map[string]bool{}
	for _, item := range snap.Issues {
		sent[item.ID] = true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.state
	next.Issues = []PitIssue{}
	next.Delivered = append([]string{}, next.Delivered...)
	for _, item := range s.state.Issues {
		if sent[item.ID] {
			next.Delivered = append(next.Delivered, item.ID)
		} else {
			next.Issues = append(next.Issues, item)
		}
	}
	return s.commit(next)
}
