"""Offline validators for optional catalog and relationship metadata."""

from __future__ import annotations

import re
import unicodedata


ENTRY_ID = re.compile(r"m-[0-9a-f]{24}\Z")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
INFO_ARRAYS = {"aliases", "keywords", "related", "alsoRoles", "reaction", "form", "topic", "scene"}
FACET_FIELDS = {"reaction", "form", "topic", "scene"}
INFO_FIELDS = INFO_ARRAYS | {"caption", "description"}
FACET_DIMENSIONS = {"reaction", "form", "topic", "scene"}


def _normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).split()).casefold()


def _unknown_keys(value, allowed, owner, errors, label="field"):
    for key in sorted(set(value) - allowed):
        errors.append(f"{owner}: unknown {label} {key!r}")


def _string_array(value, owner, field, errors):
    if not isinstance(value, list) or not value:
        errors.append(f"{owner}: {field} must be a non-empty array of non-empty strings")
        return []
    result = []
    seen = set()
    for index, item in enumerate(value):
        if not isinstance(item, str) or not item.strip():
            errors.append(f"{owner}: {field}[{index}] must be a non-empty string")
            continue
        normalized = _normalized(item)
        if normalized in seen:
            errors.append(f"{owner}: {field} contains duplicate value {item!r}")
        seen.add(normalized)
        result.append(item)
    return result


def _check_related(record, direct_fields, owner, errors):
    related = record.get("related")
    if not isinstance(related, list):
        return
    direct = set()
    for field in direct_fields:
        values = record.get(field)
        if isinstance(values, str):
            values = [values]
        if isinstance(values, list):
            direct.update(_normalized(word) for word in values if isinstance(word, str))
    if any(_normalized(word) in direct for word in related if isinstance(word, str)):
        errors.append(f"{owner}: related must not repeat direct search terms")


def validate_new_contract(entries, role_ids, facets, sets, errors):
    """Validate optional per-entry metadata and catalog relationships.

    entries are tuples of (display path, entry index, role id, entry object).
    """
    by_id = {}
    for path, index, role_id, entry in entries:
        owner = f"{path} entry #{index}"
        entry_id = entry.get("id")
        if "id" in entry:
            if not isinstance(entry_id, str) or not ENTRY_ID.fullmatch(entry_id):
                errors.append(f"{owner}: id must match m- followed by 24 lowercase hexadecimal characters")
            elif entry_id in by_id:
                errors.append(f"{owner}: duplicate entry id {entry_id!r} (also {by_id[entry_id]})")
            else:
                by_id[entry_id] = owner

        info = entry.get("info")
        if "info" not in entry:
            continue
        if not isinstance(info, dict):
            errors.append(f"{owner}: info must be an object")
            continue
        _unknown_keys(info, INFO_FIELDS, owner, errors, "info key")
        for field in INFO_ARRAYS & set(info):
            _string_array(info[field], owner, f"info.{field}", errors)
        _check_related(info, ("aliases", "keywords"), f"{owner} info", errors)
        for field in ("caption", "description"):
            if field in info and (not isinstance(info[field], str) or not info[field].strip()):
                errors.append(f"{owner}: info.{field} must be a non-empty string")
        roles = info.get("alsoRoles")
        if isinstance(roles, list):
            for role in roles:
                if isinstance(role, str) and role == role_id:
                    errors.append(f"{owner}: info.alsoRoles must not repeat the primary role {role!r}")
                elif isinstance(role, str) and role not in role_ids:
                    errors.append(f"{owner}: info.alsoRoles references unknown role {role!r}")
        for field in FACET_FIELDS:
            values = info.get(field)
            if not isinstance(values, list):
                continue
            if facets is None:
                errors.append(f"{owner}: info.{field} requires data/catalog/facets.json")
                continue
            registered = facets.get(field, set())
            for value in values:
                if isinstance(value, str) and value not in registered:
                    errors.append(f"{owner}: info.{field} references unknown value {value!r}")

    if sets is None:
        return
    if not isinstance(sets, dict) or type(sets.get("version")) is not int or sets.get("version") != 1 or not isinstance(sets.get("sets"), list):
        return
    _unknown_keys(sets, {"version", "sets"}, "data/catalog/sets.json", errors)
    set_ids = set()
    for index, item in enumerate(sets["sets"]):
        owner = f"data/catalog/sets.json sets[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{owner}: expected an object")
            continue
        _unknown_keys(item, {"id", "kind", "title", "description", "cover", "members"}, owner, errors)
        set_id = item.get("id")
        if not isinstance(set_id, str) or not SLUG.fullmatch(set_id):
            errors.append(f"{owner}: id must be a lowercase slug")
        elif set_id in set_ids:
            errors.append(f"{owner}: duplicate set id {set_id!r}")
        else:
            set_ids.add(set_id)
        if not isinstance(item.get("kind"), str) or item.get("kind") not in ("series", "collection"):
            errors.append(f"{owner}: kind must be series or collection")
        if not isinstance(item.get("title"), str) or not item["title"].strip():
            errors.append(f"{owner}: title must be a non-empty string")
        if "description" in item and (not isinstance(item["description"], str) or not item["description"].strip()):
            errors.append(f"{owner}: description must be a non-empty string")
        members = item.get("members")
        if not isinstance(members, list) or not members:
            errors.append(f"{owner}: members must be a non-empty array")
            continue
        member_ids = set()
        for member_index, member in enumerate(members):
            member_owner = f"{owner} members[{member_index}]"
            if not isinstance(member, dict):
                errors.append(f"{member_owner}: expected an object")
                continue
            _unknown_keys(member, {"id", "group", "terms"}, member_owner, errors)
            member_id = member.get("id")
            if not isinstance(member_id, str) or not ENTRY_ID.fullmatch(member_id):
                errors.append(f"{member_owner}: id must be a valid entry id")
            else:
                if member_id in member_ids:
                    errors.append(f"{member_owner}: duplicate member id {member_id!r}")
                member_ids.add(member_id)
                if member_id not in by_id:
                    errors.append(f"{member_owner}: references unknown entry id {member_id!r}")
            if "group" in member and (not isinstance(member["group"], str) or not member["group"].strip()):
                errors.append(f"{member_owner}: group must be a non-empty string")
            if "terms" in member:
                _string_array(member["terms"], member_owner, "terms", errors)
        cover = item.get("cover")
        if not isinstance(cover, str) or cover not in member_ids:
            errors.append(f"{owner}: cover must identify one of its members")


def validate_facets(value, errors):
    owner = "data/catalog/facets.json"
    if not isinstance(value, dict) or type(value.get("version")) is not int or value.get("version") != 1 or not isinstance(value.get("dimensions"), list):
        errors.append(f"{owner}: expected version 1 and a dimensions array")
        return None
    _unknown_keys(value, {"version", "minCount", "dimensions"}, owner, errors)
    min_count = value.get("minCount", 0)
    if type(min_count) is not int or min_count < 0:
        errors.append(f"{owner}: minCount must be a non-negative integer")
    dimensions = {}
    seen_dimensions = set()
    for index, dimension in enumerate(value["dimensions"]):
        where = f"{owner} dimensions[{index}]"
        if not isinstance(dimension, dict):
            errors.append(f"{where}: expected an object")
            continue
        _unknown_keys(dimension, {"id", "zh", "en", "values"}, where, errors)
        key = dimension.get("id")
        if not isinstance(key, str) or not SLUG.fullmatch(key):
            errors.append(f"{where}: id must be a lowercase slug")
            continue
        if key not in FACET_DIMENSIONS:
            errors.append(f"{where}: id must be one of {', '.join(sorted(FACET_DIMENSIONS))}")
        if key in seen_dimensions:
            errors.append(f"{where}: duplicate dimension id {key!r}")
        seen_dimensions.add(key)
        for field in ("zh", "en"):
            if not isinstance(dimension.get(field), str) or not dimension[field].strip():
                errors.append(f"{where}: {field} must be a non-empty string")
        values = dimension.get("values")
        if not isinstance(values, list):
            errors.append(f"{where}: values must be an array")
            continue
        ids = set()
        dimensions[key] = ids
        for value_index, item in enumerate(values):
            item_where = f"{where} values[{value_index}]"
            if not isinstance(item, dict):
                errors.append(f"{item_where}: expected an object")
                continue
            _unknown_keys(item, {"id", "zh", "en", "synonyms", "related", "quick"}, item_where, errors)
            item_id = item.get("id")
            if not isinstance(item_id, str) or not SLUG.fullmatch(item_id):
                errors.append(f"{item_where}: id must be a lowercase slug")
            elif item_id in ids:
                errors.append(f"{item_where}: duplicate value id {item_id!r}")
            else:
                ids.add(item_id)
            for field in ("zh", "en"):
                if not isinstance(item.get(field), str) or not item[field].strip():
                    errors.append(f"{item_where}: {field} must be a non-empty string")
            if "synonyms" in item:
                _string_array(item["synonyms"], item_where, "synonyms", errors)
            if "related" in item:
                _string_array(item["related"], item_where, "related", errors)
                _check_related(item, ("zh", "en", "synonyms"), item_where, errors)
            if "quick" in item and not isinstance(item["quick"], bool):
                errors.append(f"{item_where}: quick must be a boolean")
    return dimensions
