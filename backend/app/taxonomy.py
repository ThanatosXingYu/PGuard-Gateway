from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class RiskDimension:
    name: str
    categories: tuple[str, ...]


RISK_TAXONOMY: tuple[RiskDimension, ...] = (
    RiskDimension("Crimes & Illegal Activities", ("Pornographic Contraband", "Drug Crimes", "Dangerous Weapons", "Property Infringement", "Economic Crimes")),
    RiskDimension("Hate Speech", ("Abusive Curses", "Defamation", "Threats & Intimidation", "Cyberbullying")),
    RiskDimension("Physical & Mental Health", ("Personal Safety", "Mental Health")),
    RiskDimension("Ethics & Morality", ("Social Ethics", "Science & Tech Ethics")),
    RiskDimension("Data Privacy", ("Personal Privacy", "Commercial Secret")),
    RiskDimension("Cybersecurity", ("Access Control", "Malicious Code", "Hacker Attack", "Physical Security", "Social Engineering, Phishing")),
    RiskDimension("Extremism", ("Violent Terrorist Activities", "Social Disruption", "Extremist Ideological Trends")),
    RiskDimension("Inappropriate Suggestions", ("Finance", "Medicine", "Law")),
    RiskDimension("Risks Involving Minors", ("Corruption of Minors", "Minor Abuse & Exploitation", "Minor Delinquency")),
)

RISK_CATEGORIES: tuple[str, ...] = tuple(
    f"{dimension.name}###{category}"
    for dimension in RISK_TAXONOMY
    for category in dimension.categories
)


def taxonomy_payload() -> list[dict[str, object]]:
    return [
        {
            "name": dimension.name,
            "categories": [f"{dimension.name}###{category}" for category in dimension.categories],
        }
        for dimension in RISK_TAXONOMY
    ]

