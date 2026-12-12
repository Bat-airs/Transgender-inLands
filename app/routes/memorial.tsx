import { useLoaderData } from "react-router";
import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";

interface MemorialItem {
  memorial_id: string;
  name: string;
  dates: string;
  tribute: string;
}

export async function loader() {
  const data = await backendServerGet<{ items: MemorialItem[] }>("memorials").catch(() => ({
    items: [],
  }));
  return { items: data.items ?? [] };
}

export default function MemorialPage() {
  const { items } = useLoaderData<typeof loader>();

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          纪念墙
        </Typography>
        <Typography variant="body2" color="text.secondary">
          铭记曾经同行过的姐妹与伙伴。
        </Typography>
      </Box>

      {items.length === 0 ? (
        <Card variant="outlined">
          <CardContent sx={{ textAlign: "center", py: 5 }}>
            <Typography color="text.secondary">愿每一朵花都被温柔记住。</Typography>
          </CardContent>
        </Card>
      ) : (
        <Stack spacing={2}>
          {items.map((m) => (
            <Card key={m.memorial_id} variant="outlined">
              <CardContent>
                <Typography variant="h6" sx={{ fontWeight: 600 }}>
                  {m.name} {m.dates ? `（${m.dates}）` : ""}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1, whiteSpace: "pre-wrap" }}>
                  {m.tribute}
                </Typography>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
