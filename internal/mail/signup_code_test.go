package mail

import (
	"bytes"
	"context"
	"errors"
	"net/mail"
	"strings"
	"testing"
	"time"
)

func TestRegistrationSender(t *testing.T) {
	svc := New(nil, t.TempDir(), Options{SignupOnly: true})
	ctx := context.Background()
	if svc.Enabled(ctx) {
		t.Fatal("verification sender enabled general mail")
	}
	for _, kind := range Kinds {
		if err := svc.Send(ctx, Message{Kind: kind}); !errors.Is(err, ErrDisabled) {
			t.Fatalf("general mail kind %s allowed", kind)
		}
	}
	msg := Message{Kind: KindVerifySignup, Vars: Vars{CodeSignup: true, SignupCode: "000124"}}
	subject, body, err := Render(msg, "https://example.test")
	if err != nil || !strings.Contains(body, msg.Vars.SignupCode) || strings.Contains(subject, msg.Vars.SignupCode) {
		t.Fatal("misplaced signup code")
	}
	data, err := Assemble("流星日程 <test@example.test>", "member@example.test", subject, body, "https://example.test", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	from, err := parsed.Header.AddressList("From")
	if err != nil || len(from) != 1 || from[0].Name != "流星日程" || from[0].Address != "test@example.test" || strings.Contains(parsed.Header.Get("From"), "流星日程") {
		t.Fatal("encoded sender name did not round trip")
	}
}
