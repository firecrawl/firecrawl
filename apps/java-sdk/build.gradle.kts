plugins {
    `java-library`
    id("com.vanniktech.maven.publish") version "0.30.0"
}

group = "com.firecrawl"
version = "1.20.0"

java {
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
}

repositories {
    mavenCentral()
}

dependencies {
    api("com.squareup.okhttp3:okhttp:4.12.0")
    api("com.fasterxml.jackson.core:jackson-databind:2.17.2")
    api("com.fasterxml.jackson.core:jackson-annotations:2.17.2")
    api("com.fasterxml.jackson.datatype:jackson-datatype-jdk8:2.17.2")

    testImplementation("org.junit.jupiter:junit-jupiter:5.10.3")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher:1.10.3")
}

tasks.test {
    useJUnitPlatform()
}

tasks.withType<Javadoc> {
    options {
        (this as StandardJavadocDocletOptions).apply {
            addStringOption("Xdoclint:none", "-quiet")
        }
    }
}

mavenPublishing {
    publishToMavenCentral(com.vanniktech.maven.publish.SonatypeHost.CENTRAL_PORTAL)
    signAllPublications()

    coordinates("com.firecrawl", "firecrawl-java", version.toString())

    pom {
        name.set("Firecrawl Java SDK")
        description.set("Java SDK for Firecrawl, the knowledge infrastructure to make your agents smarter. Search, scrape and interact with the web, and use Firecrawl Alexandria data providers through Agent runs.")
        url.set("https://github.com/firecrawl/firecrawl")

        licenses {
            license {
                name.set("MIT License")
                url.set("https://opensource.org/licenses/MIT")
            }
        }

        developers {
            developer {
                name.set("Firecrawl")
                url.set("https://firecrawl.dev")
            }
        }

        scm {
            url.set("https://github.com/firecrawl/firecrawl")
            connection.set("scm:git:git://github.com/firecrawl/firecrawl.git")
            developerConnection.set("scm:git:ssh://github.com/firecrawl/firecrawl.git")
        }
    }
}

// ---------------------------------------------------------------------------
// Runnable examples  (apps/java-sdk/examples)
//
//   ./gradlew compileExamplesJava                                   # just compile
//   ./gradlew runExample -Pexample=ScrapeExample -Pargs="https://example.com"
//   ./gradlew runExample -Pexample=CrawlExample -Pargs="https://docs.firecrawl.dev"
//
// They live in their own source set so the published artifact never ships
// them, and so `./gradlew build` keeps compiling them.
// ---------------------------------------------------------------------------
val examples by sourceSets.creating {
    java.srcDir("examples/src/main/java")
    compileClasspath += sourceSets["main"].output + configurations["runtimeClasspath"]
    runtimeClasspath += output + compileClasspath
}

tasks.register<JavaExec>("runExample") {
    group = "examples"
    description = "Run a bundled example, e.g. -Pexample=ScrapeExample -Pargs=\"https://example.com\""
    val exampleName = (findProperty("example") as String?) ?: "ScrapeExample"
    mainClass.set("com.firecrawl.examples.$exampleName")
    classpath = examples.runtimeClasspath
    (findProperty("args") as String?)?.let { args = it.split(" ") }
    // The documented non-environment setup: ./gradlew runExample -Pfirecrawl.apiKey=fc-...
    // Gradle's -D does not reach a forked JVM, so forward it explicitly.
    (findProperty("firecrawl.apiKey") as String?)?.let { systemProperty("firecrawl.apiKey", it) }
}

tasks.named("check") {
    dependsOn("compileExamplesJava")
}
