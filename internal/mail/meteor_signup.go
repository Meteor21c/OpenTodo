package mail

import (
	"bytes"
	_ "embed"
	"encoding/base64"
	"errors"
	"io"
	"mime/multipart"
	"mime/quotedprintable"
	"net/textproto"
	"slices"
	"strings"
)

//go:embed templates/meteor-signup.html
var signupLayout string

//go:embed templates/meteor-code.html
var signupDigitsBlock string

// The distribution's 128 px hamster calendar, embedded so opening the mail
// never contacts an external image host or sends a tracking request.
//
//go:embed templates/meteor-calendar.png
var signupLogo []byte

func signupHTML(v Vars) (string, error) {
	title, intro := "这个邮箱已注册", "请回到流星日程，使用原来的密码登录。你无需重新注册。"
	preview, block := "你可以使用原来的账号登录流星日程。", ""
	if !v.Existing {
		// The only dynamic HTML value is exactly six ASCII digits, including
		// any leading zero. Never include the address, challenge or password.
		if len(v.SignupCode) != 6 || strings.Trim(v.SignupCode, "0123456789") != "" {
			return "", errors.New("mail: invalid signup code")
		}
		title = "验证你的邮箱"
		intro = "请回到流星日程的注册窗口，输入下方验证码。"
		preview = "请在 10 分钟内完成邮箱验证，切勿将验证码转发给他人。"
		block = strings.ReplaceAll(signupDigitsBlock, "{{digits}}", v.SignupCode)
	}
	return strings.NewReplacer("{{title}}", title, "{{intro}}", intro, "{{preview}}", preview, "{{verification}}", block).Replace(signupLayout), nil
}

func textPart(w *multipart.Writer, kind, text string) error {
	part, err := w.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {kind + "; charset=utf-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return err
	}
	enc := quotedprintable.NewWriter(part)
	if _, err := io.WriteString(enc, text); err != nil {
		return err
	}
	return enc.Close()
}

// Plain text comes first. The richer alternative groups the HTML with its
// inline image so mail clients can show either representation independently.
func writeSignup(b *bytes.Buffer, plain string, v Vars) error {
	rich, err := signupHTML(v)
	if err != nil {
		return err
	}
	alt := multipart.NewWriter(b)
	b.WriteString("Content-Type: multipart/alternative; boundary=\"" + alt.Boundary() + "\"\r\n\r\n")
	if err := textPart(alt, "text/plain", plain); err != nil {
		return err
	}
	var data bytes.Buffer
	related := multipart.NewWriter(&data)
	if err := textPart(related, "text/html", rich); err != nil {
		return err
	}
	logo, err := related.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"image/png"},
		"Content-ID":                {"<meteor-calendar@meteor.invalid>"},
		"Content-Disposition":       {"inline"},
		"Content-Transfer-Encoding": {"base64"},
	})
	if err != nil {
		return err
	}
	// 57 bytes expand to the MIME line limit of 76 Base64 characters.
	for chunk := range slices.Chunk(signupLogo, 57) {
		if _, err := io.WriteString(logo, base64.StdEncoding.EncodeToString(chunk)+"\r\n"); err != nil {
			return err
		}
	}
	if err := related.Close(); err != nil {
		return err
	}
	part, err := alt.CreatePart(textproto.MIMEHeader{
		"Content-Type": {"multipart/related; type=\"text/html\"; boundary=\"" + related.Boundary() + "\""},
	})
	if err != nil {
		return err
	}
	if _, err := data.WriteTo(part); err != nil {
		return err
	}
	return alt.Close()
}
