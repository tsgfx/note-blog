package com.notesblog.architecture;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;

/**
 * 已治理边界的防回归约束。
 *
 * <p>控制器可以编排 service，但不能知道 JPA repository 的存在；repository 的调用方
 * 只在 service 层。这样新增公开查询、账号查询或后台查询时，业务规则不会重新散回 HTTP 边缘。
 */
@AnalyzeClasses(packages = "com.notesblog", importOptions = com.tngtech.archunit.core.importer.ImportOption.DoNotIncludeTests.class)
class LayeringArchitectureTest {

    @ArchTest
    static final ArchRule controllers_do_not_depend_on_repositories = noClasses()
            .that().resideInAPackage("..controller..")
            .should().dependOnClassesThat().resideInAPackage("..repository..")
            .as("controllers must not depend on repositories");

    @ArchTest
    static final ArchRule repositories_are_only_used_inside_persistence_or_service_layer = noClasses()
            .that().resideOutsideOfPackages("..service..", "..repository..")
            .should().dependOnClassesThat().resideInAPackage("..repository..")
            .as("repositories are owned by the service layer");

    @ArchTest
    static final ArchRule controllers_do_not_assemble_page_requests = noClasses()
            .that().resideInAPackage("..controller..")
            .should().dependOnClassesThat().haveFullyQualifiedName("org.springframework.data.domain.PageRequest")
            .as("pagination construction belongs to services");

    @ArchTest
    static final ArchRule controllers_do_not_assemble_sorts = noClasses()
            .that().resideInAPackage("..controller..")
            .should().dependOnClassesThat().haveFullyQualifiedName("org.springframework.data.domain.Sort")
            .as("sort construction belongs to services");
    @ArchTest
    static final ArchRule transaction_synchronization_has_one_owner = noClasses()
            .that().resideOutsideOfPackages("..common..")
            .should().dependOnClassesThat().haveFullyQualifiedName("org.springframework.transaction.support.TransactionSynchronizationManager")
            .as("post-commit side effects are owned by TransactionSideEffects");
    @ArchTest
    static final ArchRule controllers_do_not_own_configuration_values = noClasses()
            .that().resideInAPackage("..controller..")
            .should().dependOnClassesThat().haveFullyQualifiedName("org.springframework.beans.factory.annotation.Value")
            .as("configuration ownership belongs below the HTTP edge");

    @ArchTest
    static final ArchRule domain_is_independent = noClasses()
            .that().resideInAPackage("..domain..")
            .should().dependOnClassesThat()
            .resideInAnyPackage("..service..", "..controller..", "..repository..", "..config..", "..dto..", "..common..")
            .as("domain entities must not depend on outer layers");

    @ArchTest
    static final ArchRule repositories_only_depend_on_domain = noClasses()
            .that().resideInAPackage("..repository..")
            .should().dependOnClassesThat()
            .resideInAnyPackage("..service..", "..controller..", "..config..", "..dto..", "..common..")
            .as("repositories belong to persistence and may only depend on domain");

    @ArchTest
    static final ArchRule dtos_do_not_depend_on_outer_layers = noClasses()
            .that().resideInAPackage("..dto..")
            .should().dependOnClassesThat()
            .resideInAnyPackage("..service..", "..controller..", "..repository..", "..config..", "..common..")
            .as("DTOs must not depend on service, controller, repository, config, or common");

    @ArchTest
    static final ArchRule services_do_not_depend_on_controllers = noClasses()
            .that().resideInAPackage("..service..")
            .should().dependOnClassesThat().resideInAPackage("..controller..")
            .as("services must not depend on controllers");
}
