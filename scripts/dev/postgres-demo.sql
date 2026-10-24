CREATE TABLE public.tasks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'todo',
  priority integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.tasks (title, status, priority) VALUES
  ('개인 캔버스 만들기', 'done', 1),
  ('PostgreSQL 테이블 연결하기', 'doing', 2),
  ('조회 결과를 캔버스에 배치하기', 'todo', 3);
