cd /tmp/claude-1000/s/395052697874/scratchpad/acc/library
rm -rf passes data
bun src/runners/web-app/server/main.ts > ../server.log 2>&1 &
srv=$!
for i in $(seq 100); do grep -q 'Готов' ../server.log && break; sleep 0.2; done
timeout 150 bun ../pass.ts; echo "exit $?"
kill $srv; wait $srv 2>/dev/null
echo '--- server'; cat ../server.log
