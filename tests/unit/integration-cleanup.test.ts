import {describe,it,expect,vi} from 'vitest';
import {cleanupIntegrationDatabases} from '../../scripts/disposable-database-cleanup.mjs';
describe('owned disposable integration database cleanup',()=>{
  it('attempts every owned clone after a checkpoint failure and still reports failure',async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[{datname:'clip_integration_test',bytes:'20'},{datname:'clip_integration_test_f_a',bytes:'30'}]})
      .mockRejectedValueOnce(Object.assign(Error('checkpoint failed'),{code:'XX000'})).mockResolvedValueOnce({});
    const report=vi.fn();await expect(cleanupIntegrationDatabases({query},'clip_integration_test',report)).rejects.toMatchObject({message:'DISPOSABLE_DATABASE_CLEANUP_FAILED'});
    expect(query).toHaveBeenCalledTimes(3);expect(report).toHaveBeenCalledWith({event:'integrationDatabaseCleanup',ownedDatabases:2,totalDatabaseBytes:50});
  });
  it.each(['clip_platform','clip_integration_other','clip_integration_test_f_bad"name'])('never drops unowned database %s',async datname=>{
    const query=vi.fn().mockResolvedValue({rows:[{datname}]});await expect(cleanupIntegrationDatabases({query},'clip_integration_test')).rejects.toThrow();
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('rejects unsafe templates before querying',async()=>{const query=vi.fn();await expect(cleanupIntegrationDatabases({query},'canonical')).rejects.toThrow();expect(query).not.toHaveBeenCalled();});
});
