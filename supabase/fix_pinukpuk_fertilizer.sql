-- Run once in the Supabase SQL editor of the live project.
-- Pinukpuk, Kalinga (sheet row Kalinga!55): the workbook cell holds three quantities on separate lines
-- (900 bags, 1800 bags, 900 liter) that were imported as the single number 9001800900.
-- One quantity field cannot hold three amounts with different units, so they go in the remarks.
-- Changes only that row, and nothing if it was corrected already.
update activities
set units = null,
    unit_name = null,
    remarks = 'Location: All barangays · Qty: 900 bags, 1800 bags, 900 liter'
where source_ref = 'Kalinga!55' and units = 9001800900;

select title, office, units, unit_name, remarks from activities where source_ref = 'Kalinga!55';
