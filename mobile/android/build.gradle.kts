allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)

    if (newSubprojectBuildDir.asFile.path.any { it.code > 127 || it == ' ' }) {
        val imagePicker = name == "image_picker_android"
        tasks.withType<Test>().configureEach {
            val fixtures = files("src/test/resources")
            val overrides = files(temporaryDir)
            doFirst {
                // ImageResizerTest treats percent-encoded resource URLs as file paths.
                if (imagePicker) classpath = fixtures + classpath

                // AGP writes UTF-8, but Robolectric reads ISO-8859-1 properties.
                // Shadow the generated resource without rewriting AGP's outputs.
                val resource = "com/android/tools/test_config.properties"
                val config = classpath.files.map { it.resolve(resource) }.firstOrNull { it.isFile }
                if (config != null) {
                    val text = config.readText()
                    val copy = temporaryDir.resolve(resource)
                    copy.parentFile.mkdirs()
                    copy.writeText(buildString {
                        for (ch in text) {
                            if (ch.code <= 127) append(ch)
                            else append("\\u%04x".format(ch.code))
                        }
                    })
                    classpath = overrides + classpath
                }
            }
        }
    }
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
