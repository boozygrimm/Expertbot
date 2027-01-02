"""Offline screen of third-party snapshots. No HTTP and no trust in listed URLs."""
import json
from pathlib import Path
import sys


def screen(providers, results):
    audits = {r['id']:r for r in results}
    eligible, listed, missing = set(), set(), set()
    for row in providers:
        if (not row['department'].startswith('01-') or row.get('card_required') is not False
                or row.get('openai_compatible') is not True
                or row.get('tier') not in ('renewable','permanent','keyless')):
            continue
        endpoint = row.get('api_base')
        if not isinstance(endpoint, str) or not endpoint.strip():
            continue
        eligible.add(endpoint)
        audit = audits.get(row['id'])
        if not audit:
            missing.add(endpoint)
        elif (audit.get('api_base') == endpoint if audit.get('api_base') else
              bool(row.get('url')) and audit.get('url') == row.get('url')):
            count = audit.get('api_models_count')
            if type(count) is int and count > 0:
                listed.add(endpoint)
    return dict(entries=len(providers), candidate_bases=len(eligible),
                reported_models=len(listed), bases_with_missing_audit=len(missing))


if __name__ == '__main__':
    catalog, audit = (json.loads(Path(arg).read_text()) for arg in sys.argv[1:])
    print(json.dumps(screen(catalog['providers'],audit['results'])))
