import { forwardRef } from "react";
import { useSnackbar, type CustomContentProps } from "notistack";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import CheckCircleOutlineRoundedIcon from "@mui/icons-material/CheckCircleOutlineRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";

export const MuiToastContent = forwardRef<HTMLDivElement, CustomContentProps>(
  function MuiToastContent(props, ref) {
    const { id, message, variant = "default", style, className } = props;
    const { closeSnackbar } = useSnackbar();
    const theme = useTheme();

    const isAlert = variant === "error" || variant === "warning";
    let bg = theme.palette.grey[900];
    let fg = theme.palette.common.white;
    let icon = <InfoOutlinedIcon fontSize="small" />;

    if (variant === "success") {
      bg = theme.palette.success.main;
      fg = theme.palette.success.contrastText;
      icon = <CheckCircleOutlineRoundedIcon fontSize="small" />;
    } else if (variant === "warning") {
      bg = theme.palette.warning.main;
      fg = theme.palette.warning.contrastText;
      icon = <WarningAmberRoundedIcon fontSize="small" />;
    } else if (variant === "error") {
      bg = theme.palette.error.main;
      fg = theme.palette.error.contrastText;
      icon = <ErrorOutlineRoundedIcon fontSize="small" />;
    }

    return (
      <Box
        ref={ref}
        role={isAlert ? "alert" : "status"}
        className={className}
        style={style}
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "nowrap",
          gap: 1.25,
          px: 2,
          py: 1,
          borderRadius: "12px",
          bgcolor: bg,
          color: fg,
          boxShadow: theme.shadows[6],
          minWidth: { xs: "calc(100vw - 32px)", sm: 360 },
          maxWidth: { xs: "calc(100vw - 32px)", sm: 480 },
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
          {icon}
        </Box>
        <Typography
          variant="body2"
          sx={{
            flex: "1 1 auto",
            minWidth: 0,
            py: 0.5,
            overflowWrap: "anywhere",
          }}
        >
          {message}
        </Typography>
        <IconButton
          size="small"
          aria-label="关闭通知"
          onClick={() => closeSnackbar(id)}
          sx={{ color: "inherit", flex: "0 0 auto", ml: 0.5 }}
        >
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Box>
    );
  },
);
