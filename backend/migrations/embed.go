package migrations

import _ "embed"

//go:embed 001_init.sql
var init001SQL string

//go:embed 002_rbac.sql
var rbac002SQL string

//go:embed 003_post_likes_bookmarks.sql
var likesBookmarks003SQL string

//go:embed 004_home_decor.sql
var homeDecor004SQL string

//go:embed 005_coin_tasks.sql
var coinTasks005SQL string

//go:embed 004_notifications.sql
var notifications004SQL string

//go:embed 005_comment_likes.sql
var commentLikes005SQL string

//go:embed 006_suspensions.sql
var suspensions006SQL string

//go:embed 006_totp.sql
var totp006SQL string

// InitSQL 按顺序合并所有幂等 DDL 迁移脚本，供启动时统一执行。
// 通知/评论点赞/申诉与两步验证两路改动并存：先跑基础表，再跑功能表，最后跑安全补丁。
var InitSQL = init001SQL + "\n;\n" + rbac002SQL + "\n;\n" + likesBookmarks003SQL + "\n;\n" + homeDecor004SQL + "\n;\n" + coinTasks005SQL + "\n;\n" + notifications004SQL + "\n;\n" + commentLikes005SQL + "\n;\n" + suspensions006SQL + "\n;\n" + totp006SQL
