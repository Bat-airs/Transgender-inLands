import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

export interface CircularLoaderProps {
  size?: number;
  thickness?: number;
  label?: string;
  py?: number;
}

/**
 * 居中展示的原生 MUI 环形加载器（无自定义描边/色彩覆盖）。
 */
export function CircularLoader({
  size = 44,
  thickness = 4,
  label,
  py = 5,
}: CircularLoaderProps) {
  return (
    <Stack
      spacing={1.5}
      role="status"
      aria-live="polite"
      sx={{
        width: "100%",
        alignItems: "center",
        justifyContent: "center",
        py,
        px: 2,
      }}
    >
      <CircularProgress size={size} thickness={thickness} />
      {label && (
        <Typography variant="body2" color="text.secondary">
          {label}
        </Typography>
      )}
    </Stack>
  );
}
