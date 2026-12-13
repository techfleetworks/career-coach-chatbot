"use client";
import * as React from "react";
import {
  Container,
  Box,
  Stack,
  Typography,
  TextField,
  Button,
  Chip,
  Paper,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  CircularProgress,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import type { ChatResponse, Citation, NextStep, Source } from "@/shared/types";

interface Turn {
  role: "user" | "assistant";
  text?: string;
  response?: ChatResponse;
}

const OPENING_MENU: NextStep[] = [
  { action: "What does a registered nurse do?", label: "Explore a career" },
  { action: "What does it take to become a data scientist?", label: "What it takes" },
  { action: "What careers fit someone who likes helping people?", label: "Find a fit for me" },
  { action: "How much does a software developer make?", label: "Typical pay" },
];

const SOURCE_COLOR: Record<Source, "primary" | "secondary" | "default"> = {
  ONET: "primary",
  BLS_OEWS: "secondary",
  SPF: "default",
};

function CitationChip({ c }: { c: Citation }) {
  const label = c.occupationTitle
    ? `${c.label}: ${c.occupationTitle}${c.onetSocCode ? ` (${c.onetSocCode})` : ""}`
    : c.label;
  return <Chip size="small" variant="outlined" color={SOURCE_COLOR[c.source]} label={label} />;
}

function AssistantMessage({ r }: { r: ChatResponse }) {
  return (
    <Paper elevation={0} sx={{ p: 2, bgcolor: "#fff", border: "1px solid #E4E7EC" }}>
      <Typography variant="subtitle1" fontWeight={700} gutterBottom>
        {r.bluf}
      </Typography>
      {r.sections.map((s, i) => (
        <Accordion key={i} disableGutters defaultExpanded={i === 0} sx={{ boxShadow: "none" }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls={`sec-${i}`}>
            <Typography fontWeight={600}>{s.heading}</Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Typography component="div" whiteSpace="pre-line">
              {s.body}
            </Typography>
          </AccordionDetails>
        </Accordion>
      ))}
      {r.citations.length > 0 && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
          <Typography variant="caption" sx={{ alignSelf: "center" }}>
            Sources:
          </Typography>
          {r.citations.map((c, i) => (
            <CitationChip key={i} c={c} />
          ))}
        </Stack>
      )}
    </Paper>
  );
}

export default function Home() {
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [input, setInput] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  async function send(message: string) {
    const text = message.trim();
    if (!text || loading) return;
    setInput("");
    setTurns((t) => [...t, { role: "user", text }]);
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const data = (await res.json()) as ChatResponse | { error: string };
      if ("error" in data) {
        setTurns((t) => [
          ...t,
          {
            role: "assistant",
            response: {
              refused: true,
              bluf: data.error,
              sections: [],
              citations: [],
              nextSteps: [],
            },
          },
        ]);
      } else {
        setTurns((t) => [...t, { role: "assistant", response: data }]);
      }
    } catch {
      setTurns((t) => [
        ...t,
        {
          role: "assistant",
          response: {
            refused: true,
            bluf: "I couldn't reach the server. Please try again.",
            sections: [],
            citations: [],
            nextSteps: [],
          },
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  const latestNextSteps =
    turns.length > 0 ? turns[turns.length - 1]?.response?.nextSteps ?? [] : [];

  return (
    <Container maxWidth="sm" sx={{ py: 3 }}>
      <Typography variant="h5" fontWeight={800} gutterBottom>
        Tech Fleet Career Coach
      </Typography>
      <Typography variant="body2" color="text.secondary" gutterBottom>
        Grounded only in trusted O*NET and BLS data. Every answer is cited, and it says so
        honestly when it doesn&apos;t know.
      </Typography>

      {turns.length === 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" gutterBottom>
            Where would you like to start?
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {OPENING_MENU.map((m) => (
              <Button key={m.label} variant="outlined" size="small" onClick={() => send(m.action)}>
                {m.label}
              </Button>
            ))}
          </Stack>
        </Box>
      )}

      <Stack spacing={1.5} sx={{ mt: 2 }} aria-live="polite" aria-busy={loading}>
        {turns.map((t, i) =>
          t.role === "user" ? (
            <Box key={i} sx={{ alignSelf: "flex-end", maxWidth: "85%" }}>
              <Paper elevation={0} sx={{ p: 1.25, px: 1.75, bgcolor: "primary.main", color: "#fff" }}>
                <Typography variant="body2">{t.text}</Typography>
              </Paper>
            </Box>
          ) : (
            t.response && (
              <Box key={i} sx={{ alignSelf: "flex-start", width: "100%" }}>
                <AssistantMessage r={t.response} />
              </Box>
            )
          ),
        )}
        {loading && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ color: "text.secondary" }}>
            <CircularProgress size={16} />
            <Typography variant="body2">Searching the grounded data…</Typography>
          </Stack>
        )}
      </Stack>

      {latestNextSteps.length > 0 && !loading && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
          {latestNextSteps.map((s, i) => (
            <Chip
              key={i}
              label={s.label}
              onClick={() => send(s.action === "select" ? s.label : s.label)}
              clickable
            />
          ))}
        </Stack>
      )}

      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        sx={{ display: "flex", gap: 1, mt: 2 }}
      >
        <TextField
          fullWidth
          size="small"
          label="Ask about a career"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          inputProps={{ "aria-label": "Ask about a career" }}
        />
        <Button type="submit" variant="contained" disabled={loading || !input.trim()}>
          Send
        </Button>
      </Box>
    </Container>
  );
}
