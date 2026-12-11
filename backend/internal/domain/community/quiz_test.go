package community

import "testing"

func TestNormalizeFill(t *testing.T) {
	cases := [][2]string{
		{"  戊酸雌二醇！ ", "戊酸雌二醇"},
		{"Ｅ２（谷值）", "e2谷值"},
		{"Gender Dysphoria.", "genderdysphoria"},
	}
	for _, tc := range cases {
		if got := NormalizeFill(tc[0]); got != tc[1] {
			t.Fatalf("NormalizeFill(%q) = %q, want %q", tc[0], got, tc[1])
		}
	}
}

func TestGradeQuizQuestion(t *testing.T) {
	single := quizQuestionRow{
		QType:     "single",
		Options:   []string{"雌二醇", "戊酸雌二醇", "炔雌醇"},
		AnswerRaw: []any{float64(1)},
	}
	if ok, unk := gradeQuizQuestion(&single, "戊酸雌二醇"); !ok || unk {
		t.Fatalf("expected single match")
	}
	if ok, unk := gradeQuizQuestion(&single, unknownAnswerSentinel); ok || !unk {
		t.Fatalf("expected unknown")
	}

	multi := quizQuestionRow{
		QType:     "multi",
		Options:   []string{"A", "B", "C"},
		AnswerRaw: []any{float64(0), float64(2)},
	}
	if ok, _ := gradeQuizQuestion(&multi, []any{"C", "A"}); !ok {
		t.Fatalf("expected order-independent multi match")
	}
	if ok, _ := gradeQuizQuestion(&multi, []any{"A"}); ok {
		t.Fatalf("expected partial multi to fail")
	}

	fill := quizQuestionRow{
		QType:     "fill",
		AnswerRaw: []any{"Monica Helms"},
	}
	if ok, _ := gradeQuizQuestion(&fill, "  monica   helms! "); !ok {
		t.Fatalf("expected normalized fill match")
	}
}
