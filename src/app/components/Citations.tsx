"use client";
import * as React from "react";
import { Chip, Stack, Typography } from "@mui/material";
import SchoolOutlinedIcon from "@mui/icons-material/SchoolOutlined";
import PaidOutlinedIcon from "@mui/icons-material/PaidOutlined";
import HubOutlinedIcon from "@mui/icons-material/HubOutlined";
import type { Citation, Source } from "@/shared/types";
import { citationText, citationAriaLabel } from "@/shared/citation";

// The UC-7 trust surface (ADR-0007): every grounded answer shows a per-source citation. Each
// source is distinguished THREE ways — color, icon, and the leading text label — so the
// distinction never relies on color alone (WCAG 1.4.1). Used per-message here, and reusable
// per-item for the shortlist/plan answers (Epic E).

const SOURCE_COLOR: Record<Source, "primary" | "secondary" | "warning"> = {
  ONET: "primary",
  BLS_OEWS: "secondary",
  SPF: "warning",
};

// Distinct icon per source: occupation (O*NET), pay (BLS), framework (SPF).
const SOURCE_ICON: Record<Source, React.ReactElement> = {
  ONET: <SchoolOutlinedIcon />,
  BLS_OEWS: <PaidOutlinedIcon />,
  SPF: <HubOutlinedIcon />,
};

/** One source citation as a chip, distinguished by color + icon + label, with a full aria-label. */
export function CitationChip({ c }: { c: Citation }) {
  return (
    <Chip
      size="small"
      variant="outlined"
      color={SOURCE_COLOR[c.source]}
      icon={SOURCE_ICON[c.source]}
      label={citationText(c)}
      aria-label={citationAriaLabel(c)}
    />
  );
}

/** A labelled group of citations for an answer or a single item (UC-7). Renders nothing if empty. */
export function Citations({ citations, label = "Sources" }: { citations: Citation[]; label?: string }) {
  if (citations.length === 0) return null;
  return (
    <Stack
      direction="row"
      spacing={1}
      flexWrap="wrap"
      useFlexGap
      sx={{ mt: 1.5 }}
      role="group"
      aria-label={`${label} for this answer`}
    >
      <Typography variant="caption" sx={{ alignSelf: "center" }} aria-hidden>
        {label}:
      </Typography>
      {citations.map((c, i) => (
        <CitationChip key={i} c={c} />
      ))}
    </Stack>
  );
}
