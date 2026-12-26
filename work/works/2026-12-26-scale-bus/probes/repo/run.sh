for cache in 5 0; do for s in begin first second events commit; do
 D=$(mktemp -d ./k-XXXX); bun kill.ts $D seed; H=$(md5sum <$D/k.db); bun kill.ts $D $s $cache; code=$?
 [ "$H" = "$(md5sum <$D/k.db)" ] && ch=цел || ch=тронут; j=$(stat -c %s $D/k.db-journal 2>/dev/null || echo нет)
 echo "cache=$cache $s код=$code файл=$ch журнал=$j $(bun -e "import {Database} from 'bun:sqlite'; const d=new Database('$D/k.db'); console.log(JSON.stringify(d.query('select uuid,version,substr(state,1,1)||substr(state,-1) s from r').all()), JSON.stringify(d.query('select count(*) n from e').get()))")"
done; done
