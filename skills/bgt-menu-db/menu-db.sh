#!/usr/bin/env bash
# usage: menu-db.sh asis|pmx <키워드>   (java 11+ 와 bgt-be gradle 캐시의 ojdbc 를 자동으로 찾는다)
dir=$(cd "$(dirname "$0")" && pwd)
if [ -n "$JAVA_HOME" ]; then java="$(cygpath -u "$JAVA_HOME" 2>/dev/null || echo "$JAVA_HOME")/bin/java"
else java=$(command -v java || ls -d ~/.jdks/*/bin/java 2>/dev/null | tail -1); fi
jar=$(find ~/.gradle/caches/modules-2/files-2.1/com.oracle.database.jdbc -name 'ojdbc*.jar' ! -name '*-sources.jar' 2>/dev/null | sort | tail -1)
[ -x "$java" ] || [ -x "$java.exe" ] || { echo "java 를 찾지 못함: JAVA_HOME 을 JDK 11+ 로 지정하세요" >&2; exit 1; }
[ -n "$jar" ] || { echo "ojdbc jar 없음: bgt-be 에서 gradlew.bat build 를 한 번 실행해 의존성을 받으세요" >&2; exit 1; }
exec "$java" -cp "$jar" "$dir/MenuDb.java" "$@"
