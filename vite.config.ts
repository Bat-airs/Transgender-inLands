import { reactRouter } from "@react-router/dev/vite";
import { defineConfig, type Plugin } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import {
  isProtectedAdminDevPath,
  verifyAdminFromNodeRequest,
} from "./server/admin-asset-guard.mjs";

/**
 * 开发态组件保护中间件：
 * - 不独立打包，保持单一 React Router 应用与完整 Vite HMR；
 * - 任何请求命中 app/components/admin/（含 /@fs 路径）时，实时校验管理员 Cookie + Go 后端权限，
 *   非管理员直接返回 404，无法拉取后台主组件代码。
 */
function protectAdminComponentsDevPlugin(): Plugin {
  return {
    name: "protect-admin-components-dev",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!isProtectedAdminDevPath(req.url)) {
          next();
          return;
        }
        verifyAdminFromNodeRequest(req)
          .then((allowed) => {
            if (!allowed) {
              res.statusCode = 404;
              res.setHeader("Cache-Control", "private, no-store");
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end("Not Found");
              return;
            }
            res.setHeader("Cache-Control", "private, no-store");
            next();
          })
          .catch(() => {
            res.statusCode = 404;
            res.setHeader("Cache-Control", "private, no-store");
            res.end("Not Found");
          });
      });
    },
  };
}

export default defineConfig({
  plugins: [protectAdminComponentsDevPlugin(), reactRouter(), tsconfigPaths()],
  server: {
    host: "127.0.0.1",
    port: 3000,
    fs: {
      deny: [".env", ".env.*", "**/.env", "**/.env.*"],
    },
  },
  ssr: {
    noExternal: ["@mui/material", "@mui/icons-material", "@mui/x-date-pickers", "notistack"],
  },
});
