"""The other calendar and the holidays, against dates that were published."""

from datetime import date, timedelta

import pytest

from anima.core.services import almanac

NEW_YEARS = {2021: "2021-02-12", 2022: "2022-02-01", 2023: "2023-01-22", 2024: "2024-02-10", 2025: "2025-01-29", 2026: "2026-02-17",
             2027: "2027-02-06", 2028: "2028-01-26", 2029: "2029-02-13", 2030: "2030-02-03", 2031: "2031-01-23", 2032: "2032-02-11",
             2033: "2033-01-31", 2034: "2034-02-19", 2035: "2035-02-08"}


@pytest.mark.parametrize("day,words", [
    ("2026-02-17", "正月初一"), ("2027-02-05", "腊月廿九"), ("2027-02-06", "正月初一"), ("2025-07-25", "闰六月初一"),
    ("2020-05-23", "闰四月初一"), ("2023-03-22", "闰二月初一"), ("2033-12-22", "闰冬月初一"), ("2026-12-29", "冬月廿一"),
    ("2026-09-25", "八月十五"), ("2027-06-09", "五月初五"), ("2024-02-09", "腊月三十"), ("2026-06-24", "五月初十")])
def test_a_day_in_the_other_calendar(day, words):
    assert str(almanac.lunar(date.fromisoformat(day))) == words


def test_every_new_year_and_the_evening_before_it():
    for year, day in NEW_YEARS.items():
        first = date.fromisoformat(day)
        assert almanac.lunar(first) == almanac.Lunar(year, 1, False, 1) and almanac.feasts(first)[0] == "春节"
        assert almanac.feasts(first - timedelta(days=1))[0] == "除夕"


def test_months_follow_each_other_without_a_gap():
    day, last = date(2020, 1, 25), None
    while found := almanac.lunar(day):
        if last:
            assert found.day == last.day + 1 or found.day == 1 and last.day in (29, 30)
        last, day = found, day + timedelta(days=1)
    assert day == date(2100, 2, 9) and almanac.lunar(date(2020, 1, 24)) is None and almanac.lunar(day) is None


def test_solar_terms_fall_on_their_published_days():
    found = {name: f"{day.month}-{day.day}" for day, name in almanac.terms(2026).items()}
    assert found == dict(zip(almanac.TERMS, ("1-5 1-20 2-4 2-18 3-5 3-20 4-5 4-20 5-5 5-21 6-5 6-21 7-7 7-23 8-7 8-23 9-7 9-23"
                                             " 10-8 10-23 11-7 11-22 12-7 12-22").split(), strict=True))
    assert almanac.terms(2021)[date(2021, 12, 21)] == "冬至"  # A minute before midnight.
    assert almanac.terms(2025)[date(2025, 4, 4)] == "清明" and almanac.terms(2025)[date(2025, 2, 3)] == "立春"
    assert all(len(almanac.terms(y)) == 24 for y in range(2020, 2100))


@pytest.mark.parametrize("day,names", [
    ("2026-05-10", ["母亲节"]), ("2026-06-21", ["父亲节"]), ("2025-05-11", ["母亲节"]), ("2026-04-05", ["清明节"]), ("2026-10-01", ["国庆节"]),
    ("2025-10-06", ["中秋节"]), ("2025-08-29", ["七夕"]), ("2026-03-03", ["元宵节"]), ("2026-06-19", ["端午节"]), ("2026-12-29", []),
    ("2025-08-01", []), ("2020-10-01", ["中秋节", "国庆节"])])
def test_what_is_celebrated(day, names):
    assert almanac.feasts(date.fromisoformat(day)) == names


def test_the_day_in_one_line():
    assert almanac.spoken(date(2027, 2, 6)) == "2027年2月6日，星期六，农历正月初一，春节"
    assert almanac.spoken(date(2027, 2, 8)) == "2027年2月8日，星期一，农历正月初三，还在过年"
    assert almanac.spoken(date(2026, 4, 5)) == "2026年4月5日，星期日，农历二月十八，清明节"
    assert almanac.spoken(date(2026, 12, 22)).endswith("农历冬月十四，冬至")


TODAY = date(2026, 12, 29)


@pytest.mark.parametrize("words,found", [
    ("还有多久过年呀", [("春节", date(2027, 2, 6))]), ("中秋是几号", [("中秋节", date(2027, 9, 15))]), ("冬至是哪天", [("冬至", date(2027, 12, 22))]),
    ("五一去哪玩", [("劳动节", date(2027, 5, 1))]), ("十一假期出去玩吗", [("国庆节", date(2027, 10, 1))]), ("元旦有安排吗", [("元旦", date(2027, 1, 1))]),
    ("昨晚看了清明上河图", []), ("小年轻就是有活力", []), ("我十一点睡", []), ("买了五一个月的票", []), ("大雪封山了", []), ("今天好累", [])])
def test_which_holiday_a_line_is_about(words, found):
    assert almanac.named(words, TODAY) == found


@pytest.mark.parametrize("words,yes", [("今天几号", True), ("今天星期几来着？", True), ("农历多少了", True), ("今天是什么日子呀", True),
                                       ("你生日是几月几号？", True), ("周几有空一起吃饭", False), ("今天好累", False)])
def test_asking_what_day_it_is(words, yes):
    assert almanac.asks_today(words) is yes
