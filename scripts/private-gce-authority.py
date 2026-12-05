"""Bind continuation metadata to a proven retained owner; never relabel resources."""
import re


def bind_retained_authority(candidate, prior, native):
    def need(value, code):
        if not value:
            raise RuntimeError(code)

    group = prior.get('authorityGroup')
    need(isinstance(group, str) and re.fullmatch('[a-f0-9]{16}', group),
         'RETAINED_AUTHORITY_UNPROVEN')
    session = prior.get('session')
    need(isinstance(session, str) and re.fullmatch('[a-f0-9]{16}', session) and
         candidate.get('session') == native.get('session') == session,
         'RETAINED_SESSION_MISMATCH')
    need(native.get('authorityGroup') == group and native.get('quiescent') is True,
         'RETAINED_AUTHORITY_UNPROVEN')
    need(prior.get('bucket') == 'clipforge-e2e-' + group,
         'RETAINED_STAGING_BINDING_UNPROVEN')
    for field in ['applicationImages', 'runtimePolicy', 'supportImages',
                  'nativeRuntimeObject', 'whisperRevision']:
        need(prior.get(field) is not None and candidate.get(field) == prior[field],
             'RETAINED_ARTIFACT_BINDING_MISMATCH')
    rejected = prior.get('rejectedSupportImageIds')
    support = prior['supportImages']
    need(prior.get('rehydratedMediaCache') is True and
         {'postgres', 'minio'}.issubset(support) and
         isinstance(rejected, list) and len(rejected) == len(set(rejected)) and
         set(rejected) == {v['configId'] for k, v in support.items()
                           if k not in ['postgres', 'minio']},
         'RETAINED_CACHE_RESTORATION_BINDING_UNPROVEN')
    return {'authorityGroup': group, 'bucket': prior['bucket'],
            'rehydratedMediaCache': True, 'rejectedSupportImageIds': list(rejected)}


def validate_retained_continuation(candidate, prior, native, contracts):
    expected = bind_retained_authority(candidate, prior, native)
    if any(candidate.get(k) != v for k, v in expected.items()):
        raise RuntimeError('RETAINED_CONTINUATION_METADATA_MISMATCH')
    if (len(contracts) != 2 or
            {v.get('daemonKind') for v in contracts} != {'application', 'media'} or
            any(v.get('authorityGroup') != expected['authorityGroup'] or
                v.get('session') != candidate['session'] for v in contracts)):
        raise RuntimeError('RETAINED_INVENTORY_AUTHORITY_MISMATCH')
    return expected
