import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.*;
import java.util.Arrays;
import java.util.Base64;
import java.util.Properties;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

// 메뉴·화면 조회 전용(SELECT). 접속정보는 ~/.claude/bgt-key.properties 에서 읽는다(공개 레포에 두지 않음).
public class MenuDb {
  // ASIS 화면 레지스트리(구 docs/ASIS_메뉴.md 원본). 메뉴 path 는 PSCREEN_ID→SCREEN_ID 로 거슬러 만든다.
  static final String ASIS =
      "select t.tlist_id, t.system_id, t.screen_id, t.pscreen_id, t.screen_nm, t.screen_url, t.classname, t.use_yn,"
          + " (select listagg(screen_nm, ' > ') within group (order by lv desc) from"
          + "   (select level lv, screen_nm from PMSPLUS.HJPTL005 start with tlist_id = t.tlist_id"
          + "     connect by nocycle prior pscreen_id = screen_id and level < 10)"
          + "  where screen_nm is not null) menu_path"
          + " from PMSPLUS.HJPTL005 t"
          + " where upper(t.screen_id) like ? or upper(t.tlist_id) like ? or upper(t.screen_nm) like ? or upper(t.screen_url) like ?"
          + " order by t.system_id, t.screen_id fetch first 100 rows only";

  // PMX 메뉴(구 docs/PMX_메뉴.md 원본). bgt 화면은 MENU_M.MNU_URL 이 null 이라 URL 은 PRGM_MST.URL 우선.
  static final String PMX =
      "select m.mnu_id, m.mnu_nm, coalesce(p.url, m.mnu_url) url, m.use_yn, m.uppr_mnu_id, m.prgm_id,"
          + " (select listagg(mnu_nm, ' > ') within group (order by lv desc) from"
          + "   (select level lv, mnu_nm from PMX.TB_COM_MENU_M start with mnu_id = m.mnu_id and sys_cd = 'PMX'"
          + "     connect by nocycle prior uppr_mnu_id = mnu_id and mnu_id <> '000000' and sys_cd = 'PMX' and level < 10))"
          + " menu_path"
          // ANSI left join 이면 위 상관 서브쿼리가 null 을 돌려줘(19c 실측) (+) 조인을 쓴다
          + " from PMX.TB_COM_MENU_M m, PMX.TB_COM_PRGM_MST p"
          + " where p.sys_cd(+) = m.sys_cd and p.prgm_id(+) = m.prgm_id and m.sys_cd = 'PMX'"
          + "  and (upper(m.mnu_id) like ? or upper(m.mnu_nm) like ? or upper(coalesce(p.url, m.mnu_url)) like ? or upper(m.prgm_id) like ?)"
          + " order by m.mnu_id fetch first 100 rows only";

  // ENC(base64(salt16|iv16|암호문|hmac32)) → 평문, 그 외 값은 그대로. 키는 환경변수 BGT_DB_KEY(파일·레포 밖).
  // 암호화는 같은 폴더 bgt-db-crypt.ps1 (PBKDF2-SHA256 20만회 → AES-256-CBC + HMAC-SHA256).
  static String dec(String v) throws Exception {
    if (v == null || !v.startsWith("ENC(") || !v.endsWith(")")) return v;
    String key = System.getenv("BGT_DB_KEY");
    if (key == null || key.isEmpty())
      throw new IllegalStateException("NO_KEY: 환경변수 BGT_DB_KEY 없음 — 등록한 뒤 터미널·Claude Code 를 다시 시작하세요");
    byte[] b = Base64.getDecoder().decode(v.substring(4, v.length() - 1));
    byte[] k = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        .generateSecret(new PBEKeySpec(key.toCharArray(), Arrays.copyOfRange(b, 0, 16), 200000, 512)).getEncoded();
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(k, 32, 32, "HmacSHA256"));
    mac.update(b, 0, b.length - 32);
    // 키가 다르면 여기서 멈춘다 — 틀린 비밀번호로 DB 에 로그인 시도(계정 잠금)하지 않게
    if (!MessageDigest.isEqual(mac.doFinal(), Arrays.copyOfRange(b, b.length - 32, b.length)))
      throw new IllegalStateException("BAD_KEY: BGT_DB_KEY 가 파일을 암호화한 키와 다릅니다");
    Cipher c = Cipher.getInstance("AES/CBC/PKCS5Padding");
    c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(k, 0, 32, "AES"), new IvParameterSpec(b, 16, 16));
    return new String(c.doFinal(b, 32, b.length - 64), StandardCharsets.UTF_8);
  }

  public static void main(String[] a) throws Exception {
    // 콘솔 기본 인코딩이면 한글이 깨져 UTF-8 바이트로 직접 쓴다
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, "UTF-8");
    PrintStream err = new PrintStream(new FileOutputStream(FileDescriptor.err), true, "UTF-8");
    if (a.length < 2 || !(a[0].equals("asis") || a[0].equals("pmx"))) {
      err.println("usage: menu-db asis|pmx <키워드>");
      System.exit(2);
    }
    File f = new File(System.getProperty("user.home"), ".claude/bgt-key.properties");
    if (!f.isFile()) {
      err.println("접속정보 파일 없음: " + f + "\n형식:\nurl=jdbc:oracle:thin:@<host>:<port>/<service>"
          + "\nasis.user=\nasis.password=\npmx.user=\npmx.password=");
      System.exit(3);
    }
    Properties cfg = new Properties();
    try (Reader r = new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8)) {
      cfg.load(r);
    }
    Properties p = new Properties();
    p.put("user", cfg.getProperty(a[0] + ".user"));
    try {
      p.put("password", dec(cfg.getProperty(a[0] + ".password")));
    } catch (IllegalStateException e) {
      err.println(e.getMessage());
      System.exit(3);
    }
    // 한글 Windows 사용자명이면 osuser 검증에서 접속 거부(ORA-18958/17190) → ASCII 로 고정
    p.put("v$session.osuser", "menu-db");
    p.put("v$session.program", "menu-db");
    p.put("v$session.machine", "menu-db");
    String kw = "%" + String.join(" ", java.util.Arrays.copyOfRange(a, 1, a.length)).trim().toUpperCase() + "%";
    try (Connection c = DriverManager.getConnection(cfg.getProperty("url"), p);
        PreparedStatement ps = c.prepareStatement(a[0].equals("asis") ? ASIS : PMX)) {
      for (int i = 1; i <= 4; i++) ps.setString(i, kw);
      ResultSet rs = ps.executeQuery();
      ResultSetMetaData md = rs.getMetaData();
      int n = md.getColumnCount();
      StringBuilder h = new StringBuilder();
      for (int i = 1; i <= n; i++) h.append(i > 1 ? " | " : "").append(md.getColumnLabel(i));
      out.println(h);
      int rows = 0;
      while (rs.next()) {
        StringBuilder s = new StringBuilder();
        for (int i = 1; i <= n; i++) s.append(i > 1 ? " | " : "").append(rs.getString(i) == null ? "" : rs.getString(i));
        out.println(s);
        rows++;
      }
      out.println("(" + rows + "건" + (rows == 100 ? ", 상위 100건만 — 키워드를 좁히세요" : "") + ")");
    }
  }
}
