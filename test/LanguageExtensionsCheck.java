package lark;
import java.nio.file.*;
public class LanguageExtensionsCheck {
 public static void main(String[] args)throws Exception{
  if(!LanguageExtensions.forFile("a.PY").id().equals("python"))throw new AssertionError("Python detection");
  if(!LanguageExtensions.forFile("a.cpp").id().equals("cpp"))throw new AssertionError("C++ detection");
  if(LanguageExtensions.forFile("a.png")!=null)throw new AssertionError("Unknown extension");
  LanguageExtensions.set("python",true);if(!LanguageExtensions.installed().contains("python"))throw new AssertionError("Persistence");
  LanguageExtensions.set("python",false);if(LanguageExtensions.installed().contains("python"))throw new AssertionError("Removal");
  try{LanguageExtensions.set("java",false);throw new AssertionError("Java removed");}catch(RequestFail expected){}
  Path tmp=Files.createTempDirectory("lark-language-test");
  try{try{LanguageExtensions.prepare(tmp,"../outside.py");throw new AssertionError("Path escape");}catch(RequestFail expected){}
   var launch=new LanguageExtensions.Launch(LanguageExtensions.forFile("a.py"),tmp.resolve("hello world.py"),tmp.resolve("python3"));
   if(!LanguageExtensions.run(launch,null,"\"hello world\"").contains("hello world"))throw new AssertionError("Arguments");
  }finally{Files.deleteIfExists(tmp);}
  System.out.println("Language extension checks passed");
 }
}
