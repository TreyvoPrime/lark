package lark;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;

/** Local, declarative official language packs. Never execute downloaded plugin code. */
final class LanguageExtensions {
    record Pack(String id,String name,String extensions,String mode,String kind,String help,String... tools) {}
    static final List<Pack> PACKS=List.of(
        new Pack("java","Java","java","text/x-java","builtin","Built in"),
        new Pack("python","Python","py,pyw","lark-python","script","Install Python 3 and add it to PATH.","python3","python","py"),
        new Pack("javascript","JavaScript","js,mjs,cjs","lark-javascript","script","Install Node.js and add it to PATH.","node"),
        new Pack("html","HTML","html,htm","lark-html","preview","Static HTML preview"),
        new Pack("css","CSS","css","lark-css","preview","Static CSS preview"),
        new Pack("cpp","C++","cpp,cc,cxx,hpp,hh,hxx","text/x-c++src","compile","Install G++ or Clang++ on PATH.","g++","clang++"),
        new Pack("c","C","c,h","text/x-csrc","compile","Install GCC or Clang on PATH.","gcc","clang"),
        new Pack("lua","Lua","lua","lark-lua","script","Install Lua on PATH.","lua","lua5.4","lua5.3"),
        new Pack("rust","Rust","rs","lark-rust","compile","Install rustc on PATH.","rustc"),
        new Pack("go","Go","go","lark-go","script","Install Go on PATH.","go"),
        new Pack("ruby","Ruby","rb","lark-ruby","script","Install Ruby on PATH.","ruby"),
        new Pack("typescript","TypeScript","ts,tsx","lark-javascript","edit","Editing only; use the terminal to run TypeScript."),
        new Pack("sql","SQL","sql","lark-sql","edit","Editing only; no database connection."));
    static Pack forFile(String name) {
        int i=name.lastIndexOf('.');
        String ext=i<0?"":name.substring(i+1).toLowerCase(Locale.ROOT);
        return PACKS.stream().filter(p->Arrays.asList(p.extensions().split(",")).contains(ext)).findFirst().orElse(null);
    }
    static Path stateFile(){return Settings.home().resolve("language-extensions.txt");}
    static Set<String> installed() throws IOException {
        return Files.exists(stateFile())?new HashSet<>(Files.readAllLines(stateFile())):new HashSet<>();
    }
    static synchronized Json.Obj list() throws IOException {
        Set<String> installed=installed();Json.Arr arr=new Json.Arr();
        for(Pack p:PACKS){
            boolean builtin=p.kind().equals("builtin");
            arr.add(new Json.Obj().put("id",p.id()).put("name",p.name()).put("extensions",p.extensions())
                .put("mode",p.mode()).put("kind",p.kind()).put("help",p.help()).put("builtIn",builtin)
                .put("installed",builtin||installed.contains(p.id())).put("ready",p.tools().length==0||findTool(p)!=null));
        }
        return new Json.Obj().put("ok",true).put("packs",arr);
    }
    static synchronized Json.Obj set(String id,boolean enable) throws IOException {
        if(PACKS.stream().noneMatch(p->p.id().equals(id)&&!p.id().equals("java")))throw new RequestFail(400,"Unknown or built-in extension.");
        Set<String> ids=installed();if(enable)ids.add(id);else ids.remove(id);
        Path f=stateFile();Files.createDirectories(f.getParent());Path tmp=Files.createTempFile(f.getParent(),"language-extensions-",".tmp");
        try {
            Files.write(tmp,ids.stream().sorted().toList());
            try {Files.move(tmp,f,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}
            catch(AtomicMoveNotSupportedException e){Files.move(tmp,f,StandardCopyOption.REPLACE_EXISTING);}
        } finally {Files.deleteIfExists(tmp);}
        return list();
    }
    static boolean windows(){return System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win");}
    static Path findTool(Pack p){
        for(String name:p.tools())for(String dir:System.getenv().getOrDefault("PATH","").split(java.util.regex.Pattern.quote(java.io.File.pathSeparator))){
            try{
                Path folder=Path.of(dir.replace("\"",""));if(!folder.isAbsolute())continue;
                Path exe=folder.resolve(name+(windows()?".exe":""));
                if(Files.isRegularFile(exe)&&(windows()||Files.isExecutable(exe)))return exe;
            }catch(InvalidPathException|SecurityException ignored){}
        }
        return null;
    }
    record Launch(Pack pack,Path source,Path tool){}
    static synchronized Launch prepare(Path project,String rel)throws IOException{
        Projects.checkRelative(rel);Pack p=forFile(rel);
        if(p==null||!Set.of("script","compile").contains(p.kind()))throw new RequestFail(400,"This file cannot be run.");
        if(!installed().contains(p.id()))throw new RequestFail(400,"Enable "+p.name()+" in Extensions first.");
        if(rel.toLowerCase(Locale.ROOT).matches(".*\\.(h|hpp|hh|hxx)$"))throw new RequestFail(400,"Open a source file, not a header.");
        Path root=project.toRealPath(),file=Projects.resolve(root,rel);
        if(!Files.isRegularFile(file)||!file.toRealPath().startsWith(root))throw new RequestFail(400,"Choose a saved source inside the project.");
        Path tool=findTool(p);if(tool==null)throw new RequestFail(400,p.help());
        return new Launch(p,file.toRealPath(),tool);
    }
    static List<String> compile(Launch l,Path out){
        List<String> cmd=new ArrayList<>();cmd.add(l.tool().toString());
        if(l.pack().id().equals("cpp"))cmd.add("-std=c++17");
        if(l.pack().id().equals("c"))cmd.add("-std=c17");
        cmd.add(l.source().toString());cmd.add("-o");cmd.add(out.toString());return cmd;
    }
    static List<String> run(Launch l,Path out,String args){
        List<String> cmd=new ArrayList<>();
        if(out!=null)cmd.add(out.toString());
        else{
            cmd.add(l.tool().toString());
            if(l.pack().id().equals("python")){
                if(l.tool().getFileName().toString().equalsIgnoreCase("py.exe"))cmd.add("-3");cmd.add("-u");
            }
            if(l.pack().id().equals("go"))cmd.add("run");
            cmd.add(l.source().toString());
        }
        cmd.addAll(Runner.splitArgs(args));return cmd;
    }
}
