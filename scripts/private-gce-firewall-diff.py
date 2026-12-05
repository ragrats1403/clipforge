"""Compare retained firewall evidence without changing the deployment allow gate."""
import argparse
import hashlib
import json
from pathlib import Path

PINNED_SHA256 = '1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe'
ADMIN_FIELDS = {'creationTimestamp', 'description', 'kind', 'selfLink'}
UNORDERED_FIELDS = {
    'allowed', 'denied', 'ports', 'sourceRanges', 'destinationRanges',
    'sourceTags', 'targetTags', 'sourceServiceAccounts', 'targetServiceAccounts',
}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'))


def normalize(value, field=None):
    if isinstance(value, dict):
        return {key: normalize(item, key) for key, item in value.items()}
    if isinstance(value, list):
        items = [normalize(item) for item in value]
        return sorted(items, key=canonical) if field in UNORDERED_FIELDS else items
    return value


def index_rules(rows):
    result = {}
    for row in rows:
        key = (row['network'], row['name'])
        if key in result:
            raise ValueError('DUPLICATE_FIREWALL_IDENTITY')
        result[key] = normalize(row)
    return result


def compare(expected, live, pinned_sha256=PINNED_SHA256):
    if hashlib.sha256(canonical(expected).encode()).hexdigest() != pinned_sha256:
        raise ValueError('UNVERIFIED_FIREWALL_BASELINE')
    old, new = index_rules(expected), index_rules(live)
    differences = []
    for key in sorted(old.keys() | new.keys()):
        before, after = old.get(key), new.get(key)
        if before is None or after is None:
            differences.append({'identity': key, 'before': before, 'after': after, 'policyReview': True})
        else:
            for field in sorted(before.keys() | after.keys()):
                if field not in before or field not in after or before[field] != after[field]:
                    differences.append({'identity': key, 'field': field, 'before': before.get(field),
                                        'after': after.get(field), 'policyReview': field not in ADMIN_FIELDS})
    return differences


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('expected', type=Path)
    parser.add_argument('live', type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(json.loads(args.expected.read_bytes()), json.loads(args.live.read_bytes())), indent=2))
