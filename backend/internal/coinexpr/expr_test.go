package coinexpr

import "testing"

func mustEval(t *testing.T, src string, vars map[string]float64) bool {
	t.Helper()
	e, err := Parse(src)
	if err != nil {
		t.Fatalf("Parse(%q) error: %v", src, err)
	}
	got, err := e.Eval(vars)
	if err != nil {
		t.Fatalf("Eval(%q) error: %v", src, err)
	}
	return got
}

func TestEvalBasic(t *testing.T) {
	vars := map[string]float64{
		"posts_total":       2,
		"comments_total":    0,
		"signin_total":      7,
		"signin_streak":     3,
		"coin_balance":      25,
		"days_since_signup": 5,
		"is_newcomer":       1,
		"profile_complete":  1,
	}
	cases := []struct {
		expr string
		want bool
	}{
		{"posts_total >= 3", false},
		{"posts_total >= 2 && comments_total >= 1", false},
		{"posts_total >= 2 && comments_total <= 0", true},
		{"signin_total >= 7 && signin_streak >= 2", true},
		{"is_newcomer == 1 && days_since_signup <= 30", true},
		{"!(coin_balance > 100) || profile_complete == 1", true},
		{"coin_balance * 2 >= 50", true},
		{"coin_balance + 5 - 3 == 27", true},
		{"2 * (posts_total + 1) == 6", true},
		{"-1 < 0", true},
		{"1 + 2 * 3 == 7", true},
		{"10 % 3 == 1", true},
	}
	for _, c := range cases {
		if got := mustEval(t, c.expr, vars); got != c.want {
			t.Errorf("%q = %v, want %v", c.expr, got, c.want)
		}
	}
}

func TestEvalErrors(t *testing.T) {
	vars := map[string]float64{"posts_total": 1}
	bad := []string{
		"posts_total >=",
		"posts_total &&",
		"(posts_total > 1",
		"posts_total > 1)",
		"posts_total $ 2",
		"",
	}
	for _, src := range bad {
		if _, err := Parse(src); err == nil {
			t.Errorf("Parse(%q) 应报错但成功了", src)
		}
	}
	e, err := Parse("posts_total >= 1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.Eval(map[string]float64{}); err == nil {
		t.Error("未知变量应报错")
	}
	e2, err := Parse("1 / 0 == 0")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e2.Eval(vars); err == nil {
		t.Error("除以 0 应报错")
	}
}

func TestUnknownVariableMerge(t *testing.T) {
	e, err := Parse("signin_streak >= 3")
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := e.Eval(map[string]float64{"signin_streak": 5}); err != nil || !ok {
		t.Fatalf("signin_streak=5 应通过，got ok=%v err=%v", ok, err)
	}
}
