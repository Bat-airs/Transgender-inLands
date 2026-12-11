import { Suspense, lazy, useEffect, useState } from "react";
import { Box, Skeleton, Stack } from "@mui/material";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";

interface AdminOverviewData {
  stats: {
    users_total: number;
    users_pending_review: number;
    posts_active: number;
    reports_open: number;
    tickets_open: number;
    quiz_active: number;
  };
  audit_logs: Array<{
    audit_id: string;
    actor_id: string;
    action: string;
    target: string;
    created_at: number;
  }>;
}

// 仅在服务端鉴权通过后按需懒加载受保护的管理后台主组件（由 Rollup 自然拆分为独立动态 chunk
// assets/ProtectedAdminWorkspace-[hash].js，不重复打包 React/MUI，并由开发/生产服务器鉴权拦截）
const LazyAdminWorkspace = lazy(() => import("~/components/admin/ProtectedAdminWorkspace"));

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request).catch(() => null);
  if (!session || session.is_admin !== true) {
    throw new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  try {
    const overview = await backendServerGet<AdminOverviewData>(
      "admin/overview",
      session.accessToken,
    );
    return {
      authorized: true as const,
      initialOverview: overview,
    };
  } catch {
    throw new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}

export function headers() {
  return {
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
  };
}

function AdminLoadingFallback() {
  return (
    <Box sx={{ display: "flex", minHeight: "100vh", bgcolor: "background.default" }}>
      <Box
        sx={{
          width: 248,
          display: { xs: "none", md: "block" },
          p: 2,
          flexShrink: 0,
        }}
      >
        <Skeleton variant="rounded" height={36} sx={{ mb: 2.5 }} />
        <Stack spacing={1}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} variant="rounded" height={40} />
          ))}
        </Stack>
      </Box>
      <Box sx={{ flex: 1, p: { xs: 2, md: 3.5 }, pt: { xs: 8, md: 9 } }}>
        <Stack spacing={2.5} sx={{ maxWidth: 1280, mx: "auto" }}>
          <Skeleton variant="text" width={180} height={36} />
          <Box
            sx={{
              display: "grid",
              gap: 2,
              gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(6, 1fr)" },
            }}
          >
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} variant="rounded" height={88} />
            ))}
          </Box>
          <Skeleton variant="rounded" height={280} />
        </Stack>
      </Box>
    </Box>
  );
}

export default function AdminRoute() {
  const data = useLoaderData<typeof loader>();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!data?.authorized || !mounted) {
    return <AdminLoadingFallback />;
  }

  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <LazyAdminWorkspace initialOverview={data.initialOverview} />
    </Suspense>
  );
}
