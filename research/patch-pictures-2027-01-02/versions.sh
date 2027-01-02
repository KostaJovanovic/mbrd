# Unpacks web/ of old versions, by commit number, where lib.mjs looks for them.
#   bash research/patch-pictures-2027-01-02/versions.sh 18 47 ...
to=${MBRD_OLD:-/j/cache/temp/mbrd-old}
cd "$(dirname "$0")/../.."
for n in "$@"; do
  [ -d "$to/$n/web" ] && continue
  mkdir -p "$to/$n"
  git archive "$(git log --reverse --format=%h | sed -n "${n}p")" web | tar x -C "$to/$n"
done
