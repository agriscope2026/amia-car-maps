from agriclimate.plan_summary import _province_name, _several_quantities, timeline_dates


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


def test_several_quantities_in_one_cell_are_not_joined():
    assert _several_quantities("900\n1800\n900", "bags\nbags\nliter") == "900 bags, 1800 bags, 900 liter"
    assert _several_quantities("5\n10", "units") == "5, 10 (units)"
    assert _several_quantities("7000", "bags") is None
    assert _several_quantities("20\n", "bags") is None
    assert _several_quantities(20, None) is None
    assert _several_quantities(None, None) is None
