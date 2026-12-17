package mail

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime"
	"mime/multipart"
	"net/mail"
	"os"
	"strings"
	"testing"
	"time"
)

func TestMeteorSignupAlternatives(t *testing.T) {
	original, err := os.ReadFile("../../desktop/src-tauri/icons/128x128.png")
	if err != nil || !bytes.Equal(original, signupLogo) {
		t.Fatal("signup and desktop icons differ")
	}
	for _, existing := range []bool{false, true} {
		v := Vars{CodeSignup: true, Existing: existing, SignupCode: "001234"}
		subject, plain, err := Render(Message{Kind: KindVerifySignup, Vars: v}, "https://example.test")
		if err != nil {
			t.Fatal(err)
		}
		data, err := assemble("流星日程 <notify@example.test>", "member@example.test", subject, plain, "https://example.test", time.Now(), &v)
		if err != nil {
			t.Fatal(err)
		}
		if len(data) > 80*1024 || bytes.Contains(bytes.ReplaceAll(data, []byte("\r\n"), nil), []byte("\n")) {
			t.Fatal("unexpected size or bare newline")
		}
		message, err := mail.ReadMessage(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(subject, v.SignupCode) || message.Header.Get("Auto-Submitted") != "auto-generated" || message.Header.Get("X-Auto-Response-Suppress") != "All" {
			t.Fatal("unsafe verification headers")
		}
		parts := messageParts(t, message.Body, message.Header.Get("Content-Type"), "multipart/alternative")
		fallback := nextPart(t, parts, "text/plain")
		if got := strings.ReplaceAll(string(fallback), "\r\n", "\n"); got != plain {
			t.Fatal("plain text changed")
		}
		rich, err := parts.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		related := messageParts(t, rich, rich.Header.Get("Content-Type"), "multipart/related")
		html := string(nextPart(t, related, "text/html"))
		if !strings.Contains(html, "流星日程") || !strings.Contains(html, "cid:meteor-calendar@meteor.invalid") || strings.Contains(html, "{{") || strings.Contains(html, "example.test") || strings.Contains(html, "://") || strings.Contains(html, "<script") {
			t.Fatal("unsafe HTML")
		}
		if existing {
			if strings.Contains(html+plain, v.SignupCode) || !strings.Contains(html, "已注册") {
				t.Fatal("existing address received a code")
			}
		} else if strings.Count(html, ">"+v.SignupCode+"<") != 1 || !strings.Contains(html, "10 分钟") || !strings.Contains(html, "请勿将验证码") || !strings.Contains(plain, v.SignupCode) {
			t.Fatal("unreadable signup code")
		}
		image, err := related.NextPart()
		if err != nil || image.Header.Get("Content-Disposition") != "inline" || image.Header.Get("Content-ID") != "<meteor-calendar@meteor.invalid>" || image.Header.Get("Content-Type") != "image/png" {
			t.Fatal("missing inline icon")
		}
		decoded, err := io.ReadAll(base64.NewDecoder(base64.StdEncoding, image))
		if err != nil || !bytes.Equal(decoded, signupLogo) {
			t.Fatal("damaged icon")
		}
		if _, err := related.NextPart(); err != io.EOF {
			t.Fatal("unexpected related part")
		}
		if _, err := parts.NextPart(); err != io.EOF {
			t.Fatal("unexpected alternative")
		}
	}
}

func messageParts(t *testing.T, r io.Reader, header, want string) *multipart.Reader {
	t.Helper()
	kind, params, err := mime.ParseMediaType(header)
	if err != nil || kind != want || params["boundary"] == "" {
		t.Fatalf("missing %s", want)
	}
	return multipart.NewReader(r, params["boundary"])
}

func nextPart(t *testing.T, parts *multipart.Reader, kind string) []byte {
	t.Helper()
	p, err := parts.NextPart()
	if err != nil || p.Header.Get("Content-Type") != kind+"; charset=utf-8" {
		t.Fatalf("missing %s", kind)
	}
	out, err := io.ReadAll(p)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestMeteorSignupRejectsInvalidCode(t *testing.T) {
	for _, bad := range []string{"", "12345", "1234567", "<b>123", "1\n3456", "１２３４５６"} {
		if _, err := signupHTML(Vars{SignupCode: bad}); err == nil {
			t.Fatal("accepted non-six-digit code")
		}
	}
}
