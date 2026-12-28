const mode = process.argv[2];
if (mode === 'startup-exit') process.exit(0);

process.on('message', msg => {
  if (msg.type === 'stop') {
    process.disconnect();
    return;
  }
  const {index} = msg.case;
  const send = data => process.send({index, ...data});
  send({type: 'stage', stage: 'edit'});
  if (index === 2) {
    if (mode === 'timeout') return;
    if (mode === 'crash') process.exit(23);
    if (mode === 'exit') process.exit(0);
    if (mode === 'empty') {
      send({type: 'result', result: {}});
      process.disconnect();
      return;
    }
  }
  const faults = mode === 'three' ? [1, 4, 7] : mode === 'one' ? [2] : [];
  const error = faults.includes(index) ? 'injected fault at index=' + index : undefined;
  const result = {type: 'result', result: {rss: 1, error, stage: 'edit'}};
  send(result);
  if (mode === 'duplicate' || error) send(result);
  if (error) process.disconnect();
});
process.send({type: 'ready'});
