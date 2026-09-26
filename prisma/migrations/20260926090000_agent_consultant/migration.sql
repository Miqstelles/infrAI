CREATE TABLE public.agent_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE ON UPDATE CASCADE,
  status varchar(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CLOSED')),
  reserved_tokens integer NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0),
  draft jsonb, draft_id uuid, confirmed_recommendation_id uuid,
  locked_until timestamptz(6), lease_id uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX agent_sessions_owner_id_created_at_idx ON public.agent_sessions(owner_id, created_at);
CREATE INDEX agent_sessions_project_id_idx ON public.agent_sessions(project_id);
CREATE TABLE public.agent_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.agent_sessions(id) ON DELETE CASCADE ON UPDATE CASCADE,
  request_id uuid NOT NULL, user_message text NOT NULL, answer text,
  status varchar(24) NOT NULL DEFAULT 'PROCESSING', stop_reason varchar(40),
  model varchar(120) NOT NULL, prompt_version varchar(40) NOT NULL, tools_version varchar(40) NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0, output_tokens integer NOT NULL DEFAULT 0,
  duration_ms integer, created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT agent_turns_session_id_request_id_key UNIQUE(session_id,request_id)
);
CREATE INDEX agent_turns_session_id_created_at_idx ON public.agent_turns(session_id,created_at);
CREATE TABLE public.agent_tool_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turn_id uuid NOT NULL REFERENCES public.agent_turns(id) ON DELETE CASCADE ON UPDATE CASCADE,
  sequence integer NOT NULL, name varchar(80) NOT NULL, arguments jsonb NOT NULL, result jsonb NOT NULL,
  duration_ms integer NOT NULL,
  CONSTRAINT agent_tool_calls_turn_id_sequence_key UNIQUE(turn_id,sequence)
);
CREATE TABLE public.agent_daily_usage (
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE,
  day date NOT NULL, reserved_tokens integer NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0),
  PRIMARY KEY(owner_id,day)
);
ALTER TABLE public.agent_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_tool_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_daily_usage ENABLE ROW LEVEL SECURITY;
-- Agent tables are API-only: no browser writes, even when a valid JWT is used.
REVOKE ALL ON public.agent_sessions, public.agent_turns, public.agent_tool_calls, public.agent_daily_usage FROM anon, authenticated;
GRANT ALL ON public.agent_sessions, public.agent_turns, public.agent_tool_calls, public.agent_daily_usage TO service_role;
CREATE POLICY agent_sessions_own_read ON public.agent_sessions FOR SELECT TO authenticated
  USING (owner_id = auth.uid() AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.owner_id = auth.uid()));
CREATE POLICY agent_turns_own_read ON public.agent_turns FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.agent_sessions s WHERE s.id = session_id AND s.owner_id = auth.uid()));
CREATE POLICY agent_calls_own_read ON public.agent_tool_calls FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.agent_turns t JOIN public.agent_sessions s ON s.id = t.session_id WHERE t.id = turn_id AND s.owner_id = auth.uid()));
CREATE POLICY agent_usage_own_read ON public.agent_daily_usage FOR SELECT TO authenticated USING (owner_id = auth.uid());
