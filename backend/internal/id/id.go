package id

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"
)

// Prefix 严格对应根目录 AGENT.md 中的 Prefix Registry。
type Prefix string

const (
	User Prefix = "user"
	Sess Prefix = "sess"
	Svc  Prefix = "svc"
	Jti  Prefix = "jti"
	Rt   Prefix = "rt"
	Prof Prefix = "prof"
	File Prefix = "file"
	Post Prefix = "post"
	Cmt  Prefix = "cmt"
	Tag  Prefix = "tag"
	Conv Prefix = "conv"
	Msg  Prefix = "msg"
	Stkr Prefix = "stkr"
	Freq Prefix = "freq"
	Creq Prefix = "creq"
	Btl  Prefix = "btl"
	Intn Prefix = "intn"
	Tkt  Prefix = "tkt"
	Tmsg Prefix = "tmsg"
	Qst  Prefix = "qst"
	Qatt Prefix = "qatt"
	Rpt  Prefix = "rpt"
	Crss Prefix = "crss"
	Mem  Prefix = "mem"
	Txn  Prefix = "txn"
	Aud  Prefix = "aud"
	Err  Prefix = "err"
)

var registeredPrefixes = map[Prefix]struct{}{
	User: {}, Sess: {}, Svc: {}, Jti: {}, Rt: {},
	Prof: {}, File: {}, Post: {}, Cmt: {}, Tag: {}, Conv: {}, Msg: {},
	Stkr: {}, Freq: {}, Creq: {}, Btl: {}, Intn: {},
	Tkt: {}, Tmsg: {}, Qst: {}, Qatt: {}, Rpt: {},
	Crss: {}, Mem: {}, Txn: {}, Aud: {}, Err: {},
}

// \z 精确匹配字符串末尾，不会放过尾部换行符。
var fullPattern = regexp.MustCompile(`\A[a-z]{2,8}_[0-9a-zA-Z]{16,32}\z`)

func IsValid(value string, expected Prefix) bool {
	if _, ok := registeredPrefixes[expected]; !ok {
		return false
	}
	if !fullPattern.MatchString(value) {
		return false
	}
	return strings.HasPrefix(value, string(expected)+"_")
}

func IsAnyRegistered(value string) bool {
	if !fullPattern.MatchString(value) {
		return false
	}
	prefix, _, ok := strings.Cut(value, "_")
	if !ok {
		return false
	}
	_, exists := registeredPrefixes[Prefix(prefix)]
	return exists
}

// New 生成加密安全的 <prefix>_<32位hex> 对外标识符。
func New(prefix Prefix) (string, error) {
	if _, ok := registeredPrefixes[prefix]; !ok {
		return "", fmt.Errorf("unregistered identifier prefix: %s", prefix)
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return string(prefix) + "_" + hex.EncodeToString(buf), nil
}

func MustNew(prefix Prefix) string {
	v, err := New(prefix)
	if err != nil {
		panic(err)
	}
	return v
}
