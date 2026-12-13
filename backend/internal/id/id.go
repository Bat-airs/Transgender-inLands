package id

import (
	"crypto/rand"
	"fmt"
	"regexp"
	"strings"
)

const (
	base62Alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
	suffixLength   = 24
	// 62 * 4 = 248：拒绝采样阈值，消除 256 % 62 的取模偏差，保证 62 个字符严格均匀分布。
	maxUnbiasedByte = 248
)

// Prefix 严格对应根目录 AGENT.md 中的 Prefix Registry。
type Prefix string

const (
	User Prefix = "user"
	Sess Prefix = "sess"
	Susp Prefix = "susp"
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
	Task Prefix = "task"
	Noti Prefix = "noti"
	Aud  Prefix = "aud"
	Err  Prefix = "err"
	Rcv  Prefix = "rcv"
)

var registeredPrefixes = map[Prefix]struct{}{
	User: {}, Sess: {}, Susp: {}, Svc: {}, Jti: {}, Rt: {},
	Prof: {}, File: {}, Post: {}, Cmt: {}, Tag: {}, Conv: {}, Msg: {},
	Stkr: {}, Freq: {}, Creq: {}, Btl: {}, Intn: {},
	Tkt: {}, Tmsg: {}, Qst: {}, Qatt: {}, Rpt: {},
	Crss: {}, Mem: {}, Txn: {}, Task: {}, Noti: {}, Aud: {}, Err: {}, Rcv: {},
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

// New 生成加密安全、严格均匀分布的 <prefix>_<24位Base62> 对外标识符（约 143 bit 熵，包含数字与大小写字母）。
func New(prefix Prefix) (string, error) {
	if _, ok := registeredPrefixes[prefix]; !ok {
		return "", fmt.Errorf("unregistered identifier prefix: %s", prefix)
	}
	out := make([]byte, suffixLength)
	buf := make([]byte, 32)
	filled := 0
	for filled < suffixLength {
		if _, err := rand.Read(buf); err != nil {
			return "", err
		}
		for _, b := range buf {
			if b >= maxUnbiasedByte {
				continue
			}
			out[filled] = base62Alphabet[b%byte(len(base62Alphabet))]
			filled++
			if filled == suffixLength {
				break
			}
		}
	}
	return string(prefix) + "_" + string(out), nil
}

func MustNew(prefix Prefix) string {
	v, err := New(prefix)
	if err != nil {
		panic(err)
	}
	return v
}
