-- El Niño Plan of Action (summary by province): the details every intervention of the consolidated plan carries.
--   province     the plan's province as written in the workbook (e.g. "Abra", "Baguio City") – the budget per
--                province is summed on it, so an intervention is never split between provinces
--   unit_name    what one unit is (set, rolls, kg, farmers …)
--   fund_source  e.g. DA, DA/PLGU, MLGU, NIA
--   timeline     the timeline as written (e.g. "October 2026-February 2027"); start_date / end_date hold the
--                dates read from it, when it can be read
--   source_ref   the line of the original submission (sheet!row), so a figure can be traced back

alter table activities add column if not exists province text;
alter table activities add column if not exists unit_name text;
alter table activities add column if not exists fund_source text;
alter table activities add column if not exists timeline text;
alter table activities add column if not exists source_ref text;
create index if not exists activities_province_idx on activities (province);
