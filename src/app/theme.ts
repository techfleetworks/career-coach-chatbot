"use client";
import { createTheme } from "@mui/material/styles";

// Minimal theme seed. The full design system / component kit is board ticket G0.
const theme = createTheme({
  palette: {
    primary: { main: "#0B5FFF" },
    secondary: { main: "#0E7C66" },
    background: { default: "#F7F8FA" },
  },
  typography: {
    fontFamily:
      '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  shape: { borderRadius: 10 },
});

export default theme;
