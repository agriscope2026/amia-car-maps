from agriclimate.plan_summary import _province_name, timeline_dates


def test_timeline_dates():
    assert timeline_dates("October 2026-February 2027") == ("2026-10-01", "2027-02-28")
    assert timeline_dates("OCTOBER -DECEMBER 2026") == ("2026-10-01", "2026-12-31")
    assert timeline_dates("November- December2026") == ("2026-11-01", "2026-12-31")
    assert timeline_dates("Nov - Dec. 2026") == ("2026-11-01", "2026-12-31")
    assert timeline_dates("2027") == ("2027-01-01", "2027-12-31")
    assert timeline_dates("CY 2027-2030") == ("2027-01-01", "2030-12-31")
    assert timeline_dates("Medium") == (None, None)
    assert timeline_dates(None) == (None, None)


def test_province_name():
    assert _province_name("ABRA (incl. Sallapadan)") == "Abra"
    assert _province_name("MOUNTAIN PROVINCE") == "Mountain Province"
    assert _province_name("BAGUIO CITY") == "Baguio City"
