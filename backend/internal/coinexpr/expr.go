// Package coinexpr 提供一个由管理后台配置、后端安全求值的条件表达式解析器。
//
// 支持语法（与常见表达式习惯一致）：
//
//	posts_total >= 3 && comments_total >= 1
//	is_newcomer == 1 && signin_streak >= 2
//	!(coin_balance > 100) || profile_complete == 1
//
// 运算符优先级：|| < && < 比较（== != > >= < <=）< 加减 < 乘除模 < 一元（! -）。
// 变量只允许 [a-z_][a-z0-9_]*，求值前由调用方传入数值表；未知变量会返回错误。
package coinexpr

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"
)

// Expr 是解析后的条件表达式。
type Expr struct {
	src  string
	root node
}

func (e *Expr) String() string { return e.src }

// Parse 解析表达式；语法错误时返回可读的错误信息。
func Parse(src string) (*Expr, error) {
	tokens, err := tokenize(src)
	if err != nil {
		return nil, err
	}
	p := &parser{tokens: tokens}
	root, err := p.parseOr()
	if err != nil {
		return nil, err
	}
	if p.pos < len(p.tokens) && p.tokens[p.pos].kind != tokEOF {
		return nil, fmt.Errorf("表达式在 %q 之后还有无法识别的内容", p.tokens[p.pos].text)
	}
	return &Expr{src: strings.TrimSpace(src), root: root}, nil
}

// Eval 求值；vars 中缺失的变量名会报错，数值非 0 即视为真。
func (e *Expr) Eval(vars map[string]float64) (bool, error) {
	v, err := e.root.eval(vars)
	if err != nil {
		return false, err
	}
	return v != 0, nil
}

// Valid 判断表达式能否被解析（用于表单校验）。
func Valid(src string) bool {
	_, err := Parse(src)
	return err == nil
}

// ---------------- tokenizer ----------------

type tokKind int

const (
	tokNum tokKind = iota
	tokIdent
	tokOp
	tokLParen
	tokRParen
	tokEOF
)

type token struct {
	kind tokKind
	text string
	num  float64
}

var twoCharOps = []string{"&&", "||", "==", "!=", ">=", "<="}
var oneCharOps = "+-*/%!><"

func tokenize(src string) ([]token, error) {
	var out []token
	runes := []rune(src)
	i := 0
	for i < len(runes) {
		ch := runes[i]
		switch {
		case unicode.IsSpace(ch):
			i++
		case ch == '(':
			out = append(out, token{kind: tokLParen, text: "("})
			i++
		case ch == ')':
			out = append(out, token{kind: tokRParen, text: ")"})
			i++
		case unicode.IsDigit(ch) || ch == '.':
			start := i
			for i < len(runes) && (unicode.IsDigit(runes[i]) || runes[i] == '.') {
				i++
			}
			raw := string(runes[start:i])
			n, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				return nil, fmt.Errorf("无法识别的数字 %q", raw)
			}
			out = append(out, token{kind: tokNum, text: raw, num: n})
		case unicode.IsLetter(ch) || ch == '_':
			start := i
			for i < len(runes) && (unicode.IsLetter(runes[i]) || unicode.IsDigit(runes[i]) || runes[i] == '_') {
				i++
			}
			out = append(out, token{kind: tokIdent, text: strings.ToLower(string(runes[start:i]))})
		default:
			matched := false
			if i+1 < len(runes) {
				two := string(runes[i : i+2])
				for _, op := range twoCharOps {
					if two == op {
						out = append(out, token{kind: tokOp, text: two})
						i += 2
						matched = true
						break
					}
				}
			}
			if matched {
				continue
			}
			if strings.ContainsRune(string(oneCharOps), ch) {
				out = append(out, token{kind: tokOp, text: string(ch)})
				i++
				continue
			}
			return nil, fmt.Errorf("无法识别字符 %q", string(ch))
		}
	}
	out = append(out, token{kind: tokEOF})
	return out, nil
}

// ---------------- AST ----------------

type node interface {
	eval(vars map[string]float64) (float64, error)
}

type numNode float64

func (n numNode) eval(map[string]float64) (float64, error) { return float64(n), nil }

type varNode string

func (v varNode) eval(vars map[string]float64) (float64, error) {
	val, ok := vars[string(v)]
	if !ok {
		return 0, fmt.Errorf("未知变量 %q", string(v))
	}
	return val, nil
}

type unaryNode struct {
	op string
	x  node
}

func (u unaryNode) eval(vars map[string]float64) (float64, error) {
	v, err := u.x.eval(vars)
	if err != nil {
		return 0, err
	}
	switch u.op {
	case "!":
		if v != 0 {
			return 0, nil
		}
		return 1, nil
	case "-":
		return -v, nil
	}
	return 0, fmt.Errorf("不支持的一元运算符 %q", u.op)
}

type binaryNode struct {
	op   string
	l, r node
}

func (b binaryNode) eval(vars map[string]float64) (float64, error) {
	// 短路求值：&& 和 || 先求左侧。
	if b.op == "&&" || b.op == "||" {
		lv, err := b.l.eval(vars)
		if err != nil {
			return 0, err
		}
		leftTrue := lv != 0
		if b.op == "&&" && !leftTrue {
			return 0, nil
		}
		if b.op == "||" && leftTrue {
			return 1, nil
		}
		rv, err := b.r.eval(vars)
		if err != nil {
			return 0, err
		}
		if rv != 0 {
			return 1, nil
		}
		return 0, nil
	}
	lv, err := b.l.eval(vars)
	if err != nil {
		return 0, err
	}
	rv, err := b.r.eval(vars)
	if err != nil {
		return 0, err
	}
	switch b.op {
	case "+":
		return lv + rv, nil
	case "-":
		return lv - rv, nil
	case "*":
		return lv * rv, nil
	case "/":
		if rv == 0 {
			return 0, fmt.Errorf("除数为 0")
		}
		return lv / rv, nil
	case "%":
		if rv == 0 {
			return 0, fmt.Errorf("取模除数为 0")
		}
		return float64(int64(lv) % int64(rv)), nil
	case "==":
		return boolToFloat(lv == rv), nil
	case "!=":
		return boolToFloat(lv != rv), nil
	case ">":
		return boolToFloat(lv > rv), nil
	case ">=":
		return boolToFloat(lv >= rv), nil
	case "<":
		return boolToFloat(lv < rv), nil
	case "<=":
		return boolToFloat(lv <= rv), nil
	}
	return 0, fmt.Errorf("不支持的运算符 %q", b.op)
}

func boolToFloat(v bool) float64 {
	if v {
		return 1
	}
	return 0
}

// ---------------- parser（递归下降） ----------------

type parser struct {
	tokens []token
	pos    int
}

func (p *parser) peek() token { return p.tokens[p.pos] }

func (p *parser) next() token {
	t := p.tokens[p.pos]
	if t.kind != tokEOF {
		p.pos++
	}
	return t
}

func (p *parser) acceptOp(ops ...string) (string, bool) {
	t := p.peek()
	if t.kind == tokOp {
		for _, op := range ops {
			if t.text == op {
				p.next()
				return op, true
			}
		}
	}
	return "", false
}

func (p *parser) parseOr() (node, error) {
	left, err := p.parseAnd()
	if err != nil {
		return nil, err
	}
	for {
		op, ok := p.acceptOp("||")
		if !ok {
			return left, nil
		}
		right, err := p.parseAnd()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, l: left, r: right}
	}
}

func (p *parser) parseAnd() (node, error) {
	left, err := p.parseUnary()
	if err != nil {
		return nil, err
	}
	for {
		op, ok := p.acceptOp("&&")
		if !ok {
			return left, nil
		}
		right, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, l: left, r: right}
	}
}

func (p *parser) parseUnary() (node, error) {
	// 逻辑非/负号绑定在因子层（parseUnary2），这里直接进入比较层。
	return p.parseCmp()
}

func (p *parser) parseCmp() (node, error) {
	left, err := p.parseSum()
	if err != nil {
		return nil, err
	}
	op, ok := p.acceptOp("==", "!=", ">=", "<=", ">", "<")
	if !ok {
		return left, nil
	}
	right, err := p.parseSum()
	if err != nil {
		return nil, err
	}
	return binaryNode{op: op, l: left, r: right}, nil
}

func (p *parser) parseSum() (node, error) {
	left, err := p.parseTerm()
	if err != nil {
		return nil, err
	}
	for {
		op, ok := p.acceptOp("+", "-")
		if !ok {
			return left, nil
		}
		right, err := p.parseTerm()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, l: left, r: right}
	}
}

func (p *parser) parseTerm() (node, error) {
	left, err := p.parseUnary2()
	if err != nil {
		return nil, err
	}
	for {
		op, ok := p.acceptOp("*", "/", "%")
		if !ok {
			return left, nil
		}
		right, err := p.parseUnary2()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, l: left, r: right}
	}
}

// parseUnary2 处理乘除项内的逻辑非与一元负号（如 !flag、2 * -1），再落到 primary。
func (p *parser) parseUnary2() (node, error) {
	if op, ok := p.acceptOp("!", "-"); ok {
		x, err := p.parseUnary2()
		if err != nil {
			return nil, err
		}
		return unaryNode{op: op, x: x}, nil
	}
	return p.parsePrimary()
}

func (p *parser) parsePrimary() (node, error) {
	t := p.peek()
	switch t.kind {
	case tokNum:
		p.next()
		return numNode(t.num), nil
	case tokIdent:
		p.next()
		return varNode(t.text), nil
	case tokLParen:
		p.next()
		inner, err := p.parseOr()
		if err != nil {
			return nil, err
		}
		if p.peek().kind != tokRParen {
			return nil, fmt.Errorf("缺少右括号")
		}
		p.next()
		return inner, nil
	}
	return nil, fmt.Errorf("表达式不完整，无法识别 %q", t.text)
}
