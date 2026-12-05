/* global process */
// Offline process-boundary fixture: never invokes cloud commands or SSH.
process.on('message', message => {
  if (message.type !== 'run') return;
  const mode = process.argv[4];
  if (mode === 'crash') process.exit(17);
  if (mode === 'ssh-failure') process.send({type:'result',result:{verificationPassed:false,failure:'SSH_FAILURE'}});
  // hang: remain alive without result; parent watchdog must still STOP.
});
process.send({type:'ready'});
