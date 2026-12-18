package httpapi

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/OpenTodoApp/opentodo/internal/settings"
)

// Nothing in this file is a sync entity. The encrypted records and wrapping
// key live in separate 0600 secrets files, excluded from exports and backups.
// Each record is authenticated for a single user, issuer and registered site.
type meteorGrant struct {
	ID, Token, Model, Group string
	GroupID                 int64
	Expires                 time.Time
	Invalid                 bool
	Spending                *meteorSpending `json:",omitempty"`
}

func (g meteorGrant) String() string   { return "meteorGrant(redacted)" }
func (g meteorGrant) GoString() string { return g.String() }

type meteorRecord struct {
	Current *meteorGrant
	// Save this before revoking remotely. A failed request stays retryable
	// without authorising any more calls or losing a replacement grant.
	Retiring *meteorGrant
}

type meteorVault struct {
	grants, wrapping *settings.SecretsFile
	binding          string
}

func newMeteorVault(data, issuer, redirect string) meteorVault {
	return meteorVault{
		grants:   settings.NewSecretsFile(data, "meteor-connections"),
		wrapping: settings.NewSecretsFile(data, "meteor-wrapping-key"),
		binding:  "meteor-todo/v1\x00" + issuer + "\x00" + redirect + "\x00",
	}
}

var errMeteorGrant = errors.New("unavailable calendar authorization")

func meteorRandom() string {
	var raw [32]byte
	_, _ = rand.Read(raw[:])
	return base64.RawURLEncoding.EncodeToString(raw[:])
}

func meteorProof(s string) bool {
	if len(s) != 43 || strings.ContainsAny(s, "\r\n") {
		return false
	}
	raw, err := base64.RawURLEncoding.DecodeString(s)
	return err == nil && len(raw) == 32
}

// The connection manager serialises key creation and record updates.
func (v meteorVault) aead(create bool) (cipher.AEAD, error) {
	key, err := v.wrapping.Get("v1")
	if err != nil {
		return nil, errMeteorGrant
	}
	if key == "" && create {
		key = meteorRandom()
		if err := v.wrapping.Set("v1", key); err != nil {
			return nil, errMeteorGrant
		}
	}
	raw, err := base64.RawURLEncoding.DecodeString(key)
	if err != nil || len(raw) != 32 {
		return nil, errMeteorGrant
	}
	block, err := aes.NewCipher(raw)
	if err != nil {
		return nil, errMeteorGrant
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func (v meteorVault) read(uid string) (meteorRecord, error) {
	var rec meteorRecord
	text, err := v.grants.Get(uid)
	if err != nil {
		return rec, errMeteorGrant
	}
	if text == "" {
		return rec, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil {
		return rec, errMeteorGrant
	}
	a, err := v.aead(false)
	if err != nil {
		return rec, err
	}
	data, err := a.Open(nil, nil, raw, []byte(v.binding+uid))
	if err != nil || json.Unmarshal(data, &rec) != nil {
		return meteorRecord{}, errMeteorGrant
	}
	return rec, nil
}

func (v meteorVault) write(uid string, rec meteorRecord) error {
	if rec.Current == nil && rec.Retiring == nil {
		return v.grants.Delete(uid)
	}
	a, err := v.aead(true)
	if err != nil {
		return err
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return errMeteorGrant
	}
	box := a.Seal(nil, nil, data, []byte(v.binding+uid))
	return v.grants.Set(uid, base64.RawURLEncoding.EncodeToString(box))
}
