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
import type { ChatResponse, NextStep, DiscoveryState, TransferState, PlanState, ClarifyState } from "@/shared/types";
import { Citations } from "@/app/components/Citations";

interface Turn {
  role: "user" | "assistant";
  text?: string;
  response?: ChatResponse;
}

const OPENING_MENU: NextStep[] = [
  { action: "What does a registered nurse do?", label: "Explore a career" },
  { action: "What does it take to become a data scientist?", label: "What it takes" },
  { action: "Find careers that fit me", label: "Find a fit for me" },
  { action: "Use my background", label: "Use my background" },
  { action: "Build a career plan", label: "Build a career plan" },
  { action: "How much does a software developer make?", label: "Typical pay" },
  { action: "Compare work settings", label: "Compare work settings" },
];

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
      <Citations citations={r.citations} />
    </Paper>
  );
}

export default function Home() {
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [input, setInput] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  async function send(
    message: string,
    opts?: {
      discovery?: DiscoveryState;
      transfer?: TransferState;
      plan?: PlanState;
      clarify?: ClarifyState;
      display?: string;
    },
  ) {
    const text = message.trim();
    if (!text || loading) return;
    setInput("");
    setTurns((t) => [...t, { role: "user", text: opts?.display ?? text }]);
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          discovery: opts?.discovery,
          transfer: opts?.transfer,
          plan: opts?.plan,
          clarify: opts?.clarify,
        }),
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

  const latest = turns.length > 0 ? turns[turns.length - 1]?.response : undefined;
  const latestChoices = latest?.choices ?? [];
  const latestDiscovery = latest?.discovery;
  const latestTransfer = latest?.transfer;
  const latestPlan = latest?.plan;
  const latestClarify = latest?.clarify;
  const latestAcceptsText = latest?.acceptsText ?? false;
  const latestJourney = latestDiscovery || latestTransfer || latestPlan;
  const latestNextSteps = latest?.nextSteps ?? [];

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

      {latestChoices.length > 0 && !loading && (
        <Stack
          direction="row"
          spacing={1}
          flexWrap="wrap"
          useFlexGap
          sx={{ mt: 1.5 }}
          role="group"
          aria-label="Choose an answer"
          aria-live="polite"
        >
          {latestChoices.map((c, i) => (
            <Button
              key={i}
              variant="outlined"
              size="small"
              onClick={() =>
                send(c.value, { discovery: latestDiscovery, transfer: latestTransfer, plan: latestPlan, display: c.label })
              }
            >
              {c.label}
            </Button>
          ))}
        </Stack>
      )}

      {latestChoices.length === 0 && latestNextSteps.length > 0 && !loading && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
          {latestNextSteps.map((s, i) => (
            <Chip
              key={i}
              label={s.label}
              onClick={() => send(s.label)}
              clickable
            />
          ))}
        </Stack>
      )}

      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          // A typed answer continues the active journey when the turn accepts text (the transfer
          // past-title step and the plan goal step — acceptsText), or when a guided turn offers no
          // choices to tap. After a shortlist, a typed positional follow-up ("the second one") echoes
          // the clarify state so it resolves against that shortlist (UC-5). Otherwise typing bails to
          // a fresh query, preserving the discovery UX.
          send(
            input,
            (latestAcceptsText || latestChoices.length === 0) && latestJourney
              ? { discovery: latestDiscovery, transfer: latestTransfer, plan: latestPlan }
              : latestClarify
                ? { clarify: latestClarify }
                : undefined,
          );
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
